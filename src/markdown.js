/* SP Wiki — Offline Markdown Parser, Sanitizer, Wiki-Links & Tag Extractor */
(function (root) {
  'use strict';

  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function sanitizeUrl(url, allowDataImage) {
    if (!url) return '';
    var trimmed = String(url).trim();
    if (!trimmed) return '';
    // Allow relative anchors & paths
    if (trimmed.startsWith('#') || trimmed.startsWith('/')) return trimmed;
    if (/^(https?:|mailto:)/i.test(trimmed)) return trimmed;
    if (allowDataImage && /^data:image\/(png|jpeg|jpg|gif|webp|svg\+xml);base64,/i.test(trimmed)) {
      return trimmed;
    }
    return '';
  }

  function extractWikiLinks(md) {
    if (!md) return [];
    var stripped = String(md).replace(/```[\s\S]*?```/g, '').replace(/`[^`\n]+`/g, '');
    var regex = /\[\[([^\]|\n]+?)(?:\|[^\]\n]*?)?\]\]/g;
    var found = [];
    var seen = new Set();
    var m;
    while ((m = regex.exec(stripped)) !== null) {
      var target = m[1].trim();
      var key = target.toLowerCase();
      if (target && !seen.has(key)) {
        seen.add(key);
        found.push(target);
      }
    }
    return found;
  }

  function extractTags(md) {
    if (!md) return [];
    var stripped = String(md)
      .replace(/```[\s\S]*?```/g, '')
      .replace(/`[^`\n]+`/g, '')
      .replace(/\[[^\]]*\]\([^)]*\)/g, '')
      .replace(/https?:\/\/\S+/g, '');
    var regex = /(?:^|[\s,;(])#([a-zA-Z][\w/-]{0,39})\b/g;
    var found = [];
    var seen = new Set();
    var m;
    while ((m = regex.exec(stripped)) !== null) {
      var tag = m[1].toLowerCase();
      // Skip common CSS hex colors like #fff, #eee, #ef6c57, #a1b2c3d4
      if (/^(?:[0-9a-f]{6}|[0-9a-f]{8}|([0-9a-f])\1\1)$/i.test(tag)) continue;
      if (!seen.has(tag)) {
        seen.add(tag);
        found.push(tag);
      }
    }
    return found.sort();
  }

  function renderInline(raw, opts) {
    opts = opts || {};
    var resolveWikiLink = opts.resolveWikiLink || function () { return { exists: false }; };
    var tokens = [];
    var hold = function (html) {
      var id = '\u0000T' + tokens.length + '\u0000';
      tokens.push(html);
      return id;
    };

    var s = String(raw);

    // 1. Inline code
    s = s.replace(/`([^`\n]+)`/g, function (_, code) {
      return hold('<code>' + escapeHtml(code) + '</code>');
    });

    // 2. Images ![alt](url) — balanced-paren safe for Wikipedia-style URLs
    s = s.replace(/!\[([^\]]*)\]\(\s*([^()\s]*(?:\([^()\s]*\)[^()\s]*)*)\s*\)/g, function (_, alt, url) {
      var safe = sanitizeUrl(url, true);
      if (!safe) return escapeHtml(alt);
      return hold('<img src="' + escapeHtml(safe) + '" alt="' + escapeHtml(alt) + '" loading="lazy" />');
    });

    // 3. Links [label](url) — balanced-paren safe for Wikipedia-style URLs
    s = s.replace(/\[([^\]]+)\]\(\s*([^()\s]*(?:\([^()\s]*\)[^()\s]*)*)\s*\)/g, function (_, label, url) {
      var safe = sanitizeUrl(url, false);
      if (!safe) return escapeHtml(label);
      var ext = /^https?:/i.test(safe) ? ' target="_blank" rel="noopener noreferrer"' : '';
      return hold('<a href="' + escapeHtml(safe) + '"' + ext + '>' + escapeHtml(label) + '</a>');
    });

    // 4. Wiki links [[Target]] or [[Target|Alias]]
    s = s.replace(/\[\[([^\]|\n]+?)(?:\|([^\]\n]*?))?\]\]/g, function (_, target, alias) {
      var cleanTarget = target.trim();
      var display = (alias && alias.trim()) || cleanTarget;
      var info = resolveWikiLink(cleanTarget) || { exists: false };
      var cls = info.exists ? 'wiki-link' : 'wiki-link wiki-link-missing';
      var title = info.exists ? 'Open page' : 'Create page "' + cleanTarget + '"';
      return hold(
        '<a href="#" class="' + cls + '" data-wiki-target="' + escapeHtml(cleanTarget) +
        '" title="' + escapeHtml(title) + '">' + escapeHtml(display) + '</a>'
      );
    });

    // Escape all remaining text
    s = escapeHtml(s);

    // 5. Formatting
    s = s.replace(/\*\*\*(.+?)\*\*\*/g, '<strong><em>$1</em></strong>');
    s = s.replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');
    s = s.replace(/__(.+?)__/g, '<strong>$1</strong>');
    s = s.replace(/\*([^*\n]+)\*/g, '<em>$1</em>');
    s = s.replace(/(^|[\s(])_([^_\n]+)_(?=[\s).,!?]|$)/g, '$1<em>$2</em>');
    s = s.replace(/~~(.+?)~~/g, '<del>$1</del>');

    // 6. Inline #tags (after escaping so HTML entities like &#39; aren't matched)
    s = s.replace(/(^|[\s,;(])#([a-zA-Z][\w/-]{0,39})\b/g, function (full, pre, tag) {
      if (/^(?:[0-9a-f]{6}|[0-9a-f]{8}|([0-9a-f])\1\1)$/i.test(tag)) return full;
      return pre + '<span class="md-tag" data-tag="' + escapeHtml(tag.toLowerCase()) + '">#' + escapeHtml(tag) + '</span>';
    });

    // Restore placeholders
    s = s.replace(/\u0000T(\d+)\u0000/g, function (_, idx) {
      return tokens[Number(idx)] || '';
    });

    return s;
  }

  function isTableSeparator(line) {
    return /^\s*\|?(?:\s*:?-+:?\s*\|)+\s*$/.test(line) ||
      /^\s*\|?(?:\s*:?-+:?\s*\|)+\s*:?-+:?\s*\|?\s*$/.test(line);
  }

  function splitTableRow(line) {
    var s = line.trim();
    if (s.startsWith('|')) s = s.slice(1);
    if (s.endsWith('|') && !s.endsWith('\\|')) s = s.slice(0, -1);
    var cells = [];
    var cur = '';
    var inCode = false;
    for (var i = 0; i < s.length; i++) {
      if (s[i] === '`') {
        inCode = !inCode;
        cur += s[i];
      } else if (!inCode && s[i] === '\\' && s[i + 1] === '|') {
        cur += '|';
        i++;
      } else if (!inCode && s[i] === '|') {
        cells.push(cur.trim());
        cur = '';
      } else {
        cur += s[i];
      }
    }
    cells.push(cur.trim());
    return cells;
  }

  function parseTableAlign(line) {
    return splitTableRow(line).map(function (cell) {
      if (cell.startsWith(':') && cell.endsWith(':')) return 'center';
      if (cell.endsWith(':')) return 'right';
      return 'left';
    });
  }

  function renderMarkdown(md, opts, _state) {
    opts = opts || {};
    if (!md) return '';

    var state = _state || { checkboxIndex: 0 };
    var lines = String(md).replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n');
    var out = [];
    var i = 0;

    while (i < lines.length) {
      var line = lines[i];

      // Fenced code block
      var fenceMatch = line.match(/^(`{3,}|~{3,})\s*([^\s`~]*)?/);
      if (fenceMatch) {
        var fence = fenceMatch[1];
        var lang = (fenceMatch[2] || '').trim();
        var codeLines = [];
        i++;
        while (i < lines.length && !new RegExp('^' + fence[0] + '{' + fence.length + ',}\\s*$').test(lines[i])) {
          codeLines.push(lines[i]);
          i++;
        }
        i++; // skip closing fence
        var langClass = lang ? ' class="language-' + escapeHtml(lang) + '"' : '';
        var langBadge = lang ? '<span class="code-lang">' + escapeHtml(lang) + '</span>' : '';
        out.push('<div class="code-block">' + langBadge + '<pre><code' + langClass + '>' + escapeHtml(codeLines.join('\n')) + '</code></pre></div>');
        continue;
      }

      // Blank line
      if (/^\s*$/.test(line)) {
        i++;
        continue;
      }

      // Horizontal rule
      if (/^\s*(?:---+|___+|\*\*\*+)\s*$/.test(line)) {
        out.push('<hr />');
        i++;
        continue;
      }

      // Heading
      var headingMatch = line.match(/^(#{1,6})\s+(.*)$/);
      if (headingMatch) {
        var lvl = headingMatch[1].length;
        var text = headingMatch[2].replace(/\s+#+\s*$/, '');
        out.push('<h' + lvl + '>' + renderInline(text, opts) + '</h' + lvl + '>');
        i++;
        continue;
      }

      // GFM Table
      if (i + 1 < lines.length && line.indexOf('|') !== -1 && isTableSeparator(lines[i + 1])) {
        var headers = splitTableRow(line);
        var aligns = parseTableAlign(lines[i + 1]);
        i += 2;
        var rows = [];
        while (i < lines.length && lines[i].indexOf('|') !== -1 && !/^\s*$/.test(lines[i])) {
          rows.push(splitTableRow(lines[i]));
          i++;
        }
        var html = '<div class="table-wrap"><table><thead><tr>';
        headers.forEach(function (h, idx) {
          html += '<th style="text-align:' + (aligns[idx] || 'left') + '">' + renderInline(h, opts) + '</th>';
        });
        html += '</tr></thead><tbody>';
        rows.forEach(function (r) {
          html += '<tr>';
          headers.forEach(function (_, idx) {
            html += '<td style="text-align:' + (aligns[idx] || 'left') + '">' + renderInline(r[idx] || '', opts) + '</td>';
          });
          html += '</tr>';
        });
        html += '</tbody></table></div>';
        out.push(html);
        continue;
      }

      // Blockquote / Callout
      if (/^\s*>\s?/.test(line)) {
        var quoteLines = [];
        while (i < lines.length && /^\s*>\s?/.test(lines[i])) {
          quoteLines.push(lines[i].replace(/^\s*>\s?/, ''));
          i++;
        }
        var calloutMatch = quoteLines[0] && quoteLines[0].match(/^\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]\s*(.*)$/i);
        if (calloutMatch) {
          var kind = calloutMatch[1].toLowerCase();
          var title = calloutMatch[2] || calloutMatch[1].toUpperCase();
          var bodyMd = quoteLines.slice(1).join('\n');
          out.push(
            '<div class="callout callout-' + escapeHtml(kind) + '">' +
            '<div class="callout-title">' + escapeHtml(title) + '</div>' +
            '<div class="callout-body">' + renderMarkdown(bodyMd, opts, state) + '</div>' +
            '</div>'
          );
        } else {
          out.push('<blockquote>' + renderMarkdown(quoteLines.join('\n'), opts, state) + '</blockquote>');
        }
        continue;
      }

      // Nested Unordered / Task / Ordered List
      var listMatch = line.match(/^([ \t]*)([-*+]|\d+\.)\s+(.*)$/);
      if (listMatch) {
        var listLines = [];
        while (i < lines.length && /^[ \t]*([-*+]|\d+\.)\s+/.test(lines[i])) {
          listLines.push(lines[i]);
          i++;
        }
        function indentOf(ln) {
          var m = ln.match(/^([ \t]*)/);
          return m ? m[1].replace(/\t/g, '  ').length : 0;
        }
        function parseListBlock(arr, startIdx, baseIndent) {
          var firstM = arr[startIdx].match(/^[ \t]*([-*+]|\d+\.)\s+/);
          var isOrd = /\d+\./.test(firstM[1]);
          var tagName = isOrd ? 'ol' : 'ul';
          var html = '<' + tagName + ' class="md-list">';
          var k = startIdx;
          while (k < arr.length) {
            var curIndent = indentOf(arr[k]);
            if (curIndent < baseIndent) break;
            var m = arr[k].match(/^[ \t]*([-*+]|\d+\.)\s+(.*)$/);
            var itemIsOrd = /\d+\./.test(m[1]);
            if (curIndent === baseIndent && itemIsOrd !== isOrd) break;
            var itemRaw = m[2];
            var taskMatch = !itemIsOrd && itemRaw.match(/^\[( |x|X)\]\s+(.*)$/);
            var openLi;
            if (taskMatch) {
              var checked = taskMatch[1].toLowerCase() === 'x';
              var idx = state.checkboxIndex++;
              openLi =
                '<li class="task-item' + (checked ? ' checked' : '') + '">' +
                '<input type="checkbox" class="md-checkbox" data-checkbox-index="' + idx + '"' + (checked ? ' checked' : '') + ' /> ' +
                '<span>' + renderInline(taskMatch[2], opts) + '</span>';
            } else {
              openLi = '<li>' + renderInline(itemRaw, opts);
            }
            k++;
            var childHtml = '';
            while (k < arr.length && indentOf(arr[k]) > baseIndent) {
              var sub = parseListBlock(arr, k, indentOf(arr[k]));
              childHtml += sub.html;
              k = sub.nextIdx;
            }
            html += openLi + childHtml + '</li>';
          }
          html += '</' + tagName + '>';
          return { html: html, nextIdx: k };
        }
        var pIdx = 0;
        while (pIdx < listLines.length) {
          var parsed = parseListBlock(listLines, pIdx, indentOf(listLines[pIdx]));
          out.push(parsed.html);
          pIdx = parsed.nextIdx;
        }
        continue;
      }

      // Paragraph
      var pLines = [];
      while (
        i < lines.length &&
        !/^\s*$/.test(lines[i]) &&
        !/^(#{1,6})\s+/.test(lines[i]) &&
        !/^(`{3,}|~{3,})/.test(lines[i]) &&
        !/^\s*>\s?/.test(lines[i]) &&
        !/^\s*[-*+]\s+/.test(lines[i]) &&
        !/^\s*\d+\.\s+/.test(lines[i]) &&
        !/^\s*(?:---+|___+|\*\*\*+)\s*$/.test(lines[i]) &&
        !(i + 1 < lines.length && lines[i].indexOf('|') !== -1 && isTableSeparator(lines[i + 1]))
      ) {
        pLines.push(lines[i]);
        i++;
      }
      out.push('<p>' + pLines.map(function (l) { return renderInline(l, opts); }).join('<br />') + '</p>');
    }

    return out.join('\n');
  }

  function buildMarkdownTable(rows, cols, withHeader) {
    rows = Math.max(1, Math.min(50, Number(rows) || 3));
    cols = Math.max(1, Math.min(20, Number(cols) || 3));
    var makeRow = function (cells) { return '| ' + cells.join(' | ') + ' |'; };
    var lines = [];
    if (withHeader !== false) {
      var headers = [];
      for (var c = 0; c < cols; c++) headers.push('Column ' + (c + 1));
      lines.push(makeRow(headers));
    } else {
      var blankH = [];
      for (var bh = 0; bh < cols; bh++) blankH.push('');
      lines.push(makeRow(blankH));
    }
    var sep = [];
    for (var s = 0; s < cols; s++) sep.push('---');
    lines.push(makeRow(sep));
    var bodyRows = Math.max(0, rows - 1);
    for (var r = 0; r < bodyRows; r++) {
      var cells = [];
      for (var k = 0; k < cols; k++) cells.push('');
      lines.push(makeRow(cells));
    }
    return lines.join('\n') + '\n';
  }

  function htmlToMarkdown(rootEl) {
    if (!rootEl) return '';
    function textOf(node) {
      if (!node) return '';
      if (node.nodeType === 3) return node.nodeValue || '';
      if (node.nodeType !== 1) return '';
      var tag = node.tagName.toLowerCase();
      if (tag === 'br') return '\n';
      var inner = Array.from(node.childNodes).map(textOf).join('');
      if (tag === 'strong' || tag === 'b') return inner ? '**' + inner + '**' : '';
      if (tag === 'em' || tag === 'i') return inner ? '*' + inner + '*' : '';
      if (tag === 'del' || tag === 's' || tag === 'strike') return inner ? '~~' + inner + '~~' : '';
      if (tag === 'code') return inner ? '`' + inner + '`' : '';
      if (tag === 'img') {
        var imgSrc = node.getAttribute('src') || '';
        var imgAlt = node.getAttribute('alt') || '';
        return imgSrc ? '![' + imgAlt + '](' + imgSrc + ')' : '';
      }
      if (tag === 'a') {
        var wt = node.getAttribute('data-wiki-target');
        if (wt) {
          if (!inner.trim()) return '';
          return inner !== wt ? '[[' + wt + '|' + inner + ']]' : '[[' + wt + ']]';
        }
        var href = node.getAttribute('href') || '';
        return href ? '[' + inner + '](' + href + ')' : inner;
      }
      if (tag === 'span' && node.classList && node.classList.contains('md-tag')) {
        return inner;
      }
      return inner;
    }

    function blockOf(node) {
      if (!node) return '';
      if (node.nodeType === 3) {
        var t = (node.nodeValue || '').trim();
        return t ? t : '';
      }
      if (node.nodeType !== 1) return '';
      var tag = node.tagName.toLowerCase();

      if (/^h[1-6]$/.test(tag)) {
        var lvl = Number(tag[1]);
        return '#'.repeat(lvl) + ' ' + textOf(node).trim();
      }
      if (tag === 'hr') return '---';
      if (tag === 'p' || tag === 'div') {
        if (node.classList && node.classList.contains('code-block')) {
          var codeEl = node.querySelector('code');
          var langMatch = codeEl && (codeEl.className || '').match(/language-([\w-]+)/);
          var lang = langMatch ? langMatch[1] : '';
          var codeText = codeEl ? codeEl.textContent : '';
          return '```' + lang + '\n' + codeText + '\n```';
        }
        if (node.classList && node.classList.contains('callout')) {
          var kindMatch = (node.className || '').match(/callout-(note|tip|important|warning|caution)/i);
          var kind = kindMatch ? kindMatch[1].toUpperCase() : 'NOTE';
          var titleEl = node.querySelector('.callout-title');
          var bodyEl = node.querySelector('.callout-body');
          var title = titleEl ? titleEl.textContent.trim() : '';
          var bodyLines = (bodyEl ? Array.from(bodyEl.childNodes).map(blockOf).filter(Boolean).join('\n') : '').split('\n');
          return ['> [!' + kind + '] ' + title].concat(bodyLines.map(function (l) { return '> ' + l; })).join('\n');
        }
        if (node.classList && node.classList.contains('table-wrap')) {
          var tbl = node.querySelector('table');
          return tbl ? blockOf(tbl) : '';
        }
        if (node.classList && node.classList.contains('table-controls')) return '';
        // If WebKit inserted nested block elements inside a <div> (e.g., on Enter), serialize them separately!
        var hasBlockChild = Array.from(node.children).some(function (ch) {
          return /^(div|p|h[1-6]|ul|ol|blockquote|pre|table|hr)$/i.test(ch.tagName);
        });
        if (tag === 'div' && hasBlockChild) {
          return Array.from(node.childNodes).map(blockOf).filter(Boolean).join('\n');
        }
        var pText = Array.from(node.childNodes).map(textOf).join('').trim();
        return pText;
      }
      if (tag === 'pre') {
        var cEl = node.querySelector('code');
        var raw = cEl ? cEl.textContent : node.textContent;
        return '```\n' + raw + '\n```';
      }
      if (tag === 'blockquote') {
        var bq = Array.from(node.childNodes).map(blockOf).filter(Boolean).join('\n');
        return bq.split('\n').map(function (l) { return '> ' + l; }).join('\n');
      }
      if (tag === 'ul' || tag === 'ol') {
        function listToMd(listEl, depth) {
          var isOrd = listEl.tagName.toLowerCase() === 'ol';
          var pad = '  '.repeat(depth);
          var outLines = [];
          Array.from(listEl.children).forEach(function (li, idx) {
            if (li.tagName.toLowerCase() !== 'li') return;
            var cb = null;
            Array.from(li.children).forEach(function (ch) {
              if (!cb && ch.tagName.toLowerCase() === 'input' && ch.type === 'checkbox') cb = ch;
            });
            var nested = [];
            var ownText = Array.from(li.childNodes).map(function (ch) {
              if (ch.nodeType === 1) {
                var ct = ch.tagName.toLowerCase();
                if (ct === 'ul' || ct === 'ol') {
                  nested.push(listToMd(ch, depth + 1));
                  return '';
                }
                if (ct === 'input') return '';
              }
              return textOf(ch);
            }).join('').trim();
            var prefix = cb
              ? pad + '- [' + (cb.checked ? 'x' : ' ') + '] '
              : pad + (isOrd ? (idx + 1) + '. ' : '- ');
            outLines.push(prefix + ownText);
            nested.forEach(function (n) { if (n) outLines.push(n); });
          });
          return outLines.join('\n');
        }
        return listToMd(node, 0);
      }
      if (tag === 'table') {
        var rows = Array.from(node.querySelectorAll('tr'));
        if (!rows.length) return '';
        var out = [];
        rows.forEach(function (tr, ri) {
          var cells = Array.from(tr.querySelectorAll('th,td')).map(function (cell) {
            var raw = textOf(cell).replace(/\n/g, ' ').trim();
            // Escape pipes ONLY outside `inline code` spans so `a || b` stays spotless!
            var esc = '';
            var inCode = false;
            for (var ci = 0; ci < raw.length; ci++) {
              if (raw[ci] === '`') { inCode = !inCode; esc += '`'; }
              else if (!inCode && raw[ci] === '|') esc += '\\|';
              else esc += raw[ci];
            }
            return esc;
          });
          out.push('| ' + cells.join(' | ') + ' |');
          if (ri === 0) {
            out.push('| ' + cells.map(function () { return '---'; }).join(' | ') + ' |');
          }
        });
        return out.join('\n');
      }
      return Array.from(node.childNodes).map(textOf).join('').trim();
    }

    return Array.from(rootEl.childNodes)
      .map(blockOf)
      .filter(function (b) { return b !== ''; })
      .join('\n\n');
  }

  var api = {
    escapeHtml: escapeHtml,
    sanitizeUrl: sanitizeUrl,
    renderMarkdown: renderMarkdown,
    buildMarkdownTable: buildMarkdownTable,
    htmlToMarkdown: htmlToMarkdown,
    extractWikiLinks: extractWikiLinks,
    extractTags: extractTags,
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  } else {
    root.SPWikiMarkdown = api;
  }
})(typeof window !== 'undefined' ? window : globalThis);
