#!/usr/bin/env python3
"""Wraps the Korean UI strings of plugin sources in t(): 'x' -> t('x'), `a ${b} c` -> t('a {0} c', b).
Comments, regex literals, import paths and compared values (===, case) are left alone.
Usage: i18n-wrap.py file.ts...  (rewrites in place, prints the keys found)."""
import re, sys, json

HANGUL = re.compile('[\uac00-\ud7a3]')
REGEX_PREV = set('(,=:[!&|?{};+-*%<>~^')
KEYWORDS_BEFORE_REGEX = ('return', 'typeof', 'case', 'in', 'of', 'yield', 'await')

def scan_string(s, i):
    q = s[i]; j = i + 1
    while j < len(s):
        if s[j] == '\\': j += 2; continue
        if s[j] == q: return j + 1
        j += 1
    raise ValueError('unterminated string')

def scan_regex(s, i):
    j = i + 1; cls = False
    while j < len(s):
        c = s[j]
        if c == '\\': j += 2; continue
        if c == '[': cls = True
        elif c == ']': cls = False
        elif c == '/' and not cls:
            j += 1
            while j < len(s) and s[j].isalpha(): j += 1
            return j
        elif c == '\n': raise ValueError('newline in regex at %d' % i)
        j += 1
    raise ValueError('unterminated regex')

def scan_template(s, i):
    """Returns (end, parts) where parts alternate static text and expression source."""
    j = i + 1; parts = []; buf = ''
    while j < len(s):
        c = s[j]
        if c == '\\': buf += s[j:j+2]; j += 2; continue
        if c == '`': parts.append(buf); return j + 1, parts
        if c == '$' and s[j+1:j+2] == '{':
            parts.append(buf); buf = ''
            k = j + 2; depth = 1; start = k
            while depth:
                ch = s[k]
                if ch in '\'"': k = scan_string(s, k); continue
                if ch == '`': k, _ = scan_template(s, k); continue
                if ch == '{': depth += 1
                elif ch == '}':
                    depth -= 1
                    if depth == 0: break
                k += 1
            parts.append(s[start:k]); j = k + 1; continue
        buf += c; j += 1
    raise ValueError('unterminated template')

def prev_sig(out):
    k = len(out) - 1
    while k >= 0 and out[k] in ' \t\n\r': k -= 1
    return k

def excluded(out):
    tail = out.rstrip()
    return bool(re.search(r'(===|!==|==|!=|\bcase|\bfrom|\bimport|\btr\()$', tail))

def sq(text):
    # template static text -> single-quoted literal body
    text = text.replace('\\`', '`').replace('\\$', '$')
    text = text.replace("'", "\\'").replace('\n', '\\n')
    return text

keys = []

def rewrite(s):
    out = []; i = 0
    def emit(x): out.append(x)
    while i < len(s):
        c = s[i]
        if s.startswith('//', i):
            j = s.find('\n', i); j = len(s) if j < 0 else j
            emit(s[i:j]); i = j; continue
        if s.startswith('/*', i):
            j = s.find('*/', i) + 2; emit(s[i:j]); i = j; continue
        if c in '\'"':
            j = scan_string(s, i); lit = s[i:j]
            joined = ''.join(out)
            if HANGUL.search(lit) and not excluded(joined):
                body = lit[1:-1]
                if c == '"': body = body.replace('\\"', '"').replace("'", "\\'")
                keys.append(body); emit("tr('%s')" % body)
            else: emit(lit)
            i = j; continue
        if c == '`':
            j, parts = scan_template(s, i)
            statics = parts[0::2]; exprs = [rewrite(e) for e in parts[1::2]]
            joined = ''.join(out)
            if any(HANGUL.search(p) for p in statics) and not excluded(joined):
                key = ''
                for n, p in enumerate(statics):
                    key += sq(p)
                    if n < len(exprs): key += '{%d}' % n
                keys.append(key)
                emit("tr('%s'%s)" % (key, ''.join(', ' + e for e in exprs)))
            else:
                # rebuild with rewritten expressions
                b = '`'
                for n, p in enumerate(statics):
                    b += p
                    if n < len(exprs): b += '${' + exprs[n] + '}'
                emit(b + '`')
            i = j; continue
        if c == '/':
            joined = ''.join(out); k = prev_sig(joined)
            pc = joined[k] if k >= 0 else '('
            word = re.search(r'(\w+)$', joined[:k+1])
            if pc in REGEX_PREV or (word and word.group(1) in KEYWORDS_BEFORE_REGEX):
                j = scan_regex(s, i); emit(s[i:j]); i = j; continue
        emit(c); i += 1
    return ''.join(out)

for f in sys.argv[1:]:
    src = open(f, encoding='utf8').read()
    new = rewrite(src)
    if new != src:
        if "from './i18n.ts'" not in new:
            # after the last import line
            lines = new.split('\n'); last = max((n for n, l in enumerate(lines) if l.startswith('import ')), default=-1)
            lines.insert(last + 1, "import { t as tr } from './i18n.ts'")
            new = '\n'.join(lines)
        open(f, 'w', encoding='utf8').write(new)
json.dump(sorted(set(keys)), sys.stdout, ensure_ascii=False, indent=0)
