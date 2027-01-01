/**
 * PRISM Script (PS) — Hand-written Lexer.
 * Tokenizes source code with exact line/column tracking, nested template strings,
 * block/line comments, numeric literals (decimal, float, scientific, hex, binary),
 * and full diagnostic reporting.
 */

import { PS_KEYWORDS_MAP, TokenKind, type PsDiagnostic, type Token } from './tokens';

export interface LexResult {
  tokens: Token[];
  diagnostics: PsDiagnostic[];
}

interface TemplateBraceFrame {
  depth: number;
}

function isAlpha(ch: string): boolean {
  const c = ch.charCodeAt(0);
  return (c >= 65 && c <= 90) || (c >= 97 && c <= 122) || c === 95; // A-Z, a-z, _
}

function isDigit(ch: string): boolean {
  const c = ch.charCodeAt(0);
  return c >= 48 && c <= 57;
}

function isAlphaNumeric(ch: string): boolean {
  return isAlpha(ch) || isDigit(ch);
}

function isHexDigit(ch: string): boolean {
  return /[0-9a-fA-F]/.test(ch);
}

export function lexPrismScript(source: string): LexResult {
  const src = source.replace(/\r\n?/g, '\n');
  const len = src.length;
  const tokens: Token[] = [];
  const diagnostics: PsDiagnostic[] = [];

  let pos = 0;
  let line = 1;
  let col = 1;
  let hadNewline = false;
  const templateStack: TemplateBraceFrame[] = [];

  const peek = (offset = 0): string => (pos + offset < len ? src[pos + offset] : '\0');

  const advance = (): string => {
    const ch = src[pos++] ?? '\0';
    if (ch === '\n') {
      line++;
      col = 1;
    } else {
      col++;
    }
    return ch;
  };

  const match = (expected: string): boolean => {
    if (peek() !== expected) return false;
    advance();
    return true;
  };

  const addError = (code: string, message: string, l = line, c = col) => {
    diagnostics.push({ severity: 'error', code, message, line: l, col: c, phase: 'lex' });
  };

  const pushToken = (
    kind: TokenKind,
    lexeme: string,
    startLine: number,
    startCol: number,
    startOffset: number,
    literal?: string | number | boolean | null,
  ) => {
    tokens.push({
      kind,
      lexeme,
      literal,
      line: startLine,
      col: startCol,
      offset: startOffset,
      end: pos,
      hadNewlineBefore: hadNewline,
    });
    hadNewline = false;
  };

  const readEscape = (): string => {
    const ch = advance();
    switch (ch) {
      case 'n': return '\n';
      case 'r': return '\r';
      case 't': return '\t';
      case '\\': return '\\';
      case '"': return '"';
      case "'": return "'";
      case '`': return '`';
      case '$': return '$';
      case '0': return '\0';
      default: return ch;
    }
  };

  const scanTemplate = (isHead: boolean, startLine: number, startCol: number, startOffset: number) => {
    let value = '';
    while (pos < len) {
      const ch = peek();
      if (ch === '`') {
        advance();
        pushToken(
          isHead ? TokenKind.TemplateNoSub : TokenKind.TemplateTail,
          src.slice(startOffset, pos),
          startLine,
          startCol,
          startOffset,
          value,
        );
        return;
      }
      if (ch === '$' && peek(1) === '{') {
        advance();
        advance();
        templateStack.push({ depth: 0 });
        pushToken(
          isHead ? TokenKind.TemplateHead : TokenKind.TemplateMiddle,
          src.slice(startOffset, pos),
          startLine,
          startCol,
          startOffset,
          value,
        );
        return;
      }
      if (ch === '\\') {
        advance();
        value += readEscape();
        continue;
      }
      value += advance();
    }
    addError('PS1002', 'String template não fechada (falta crase `).', startLine, startCol);
    pushToken(
      isHead ? TokenKind.TemplateNoSub : TokenKind.TemplateTail,
      src.slice(startOffset, pos),
      startLine,
      startCol,
      startOffset,
      value,
    );
  };

  const scanString = (quote: string, startLine: number, startCol: number, startOffset: number) => {
    let value = '';
    while (pos < len) {
      const ch = peek();
      if (ch === quote) {
        advance();
        pushToken(TokenKind.String, src.slice(startOffset, pos), startLine, startCol, startOffset, value);
        return;
      }
      if (ch === '\n') {
        addError('PS1001', 'String literal não fechada antes da quebra de linha.', startLine, startCol);
        pushToken(TokenKind.String, src.slice(startOffset, pos), startLine, startCol, startOffset, value);
        return;
      }
      if (ch === '\\') {
        advance();
        value += readEscape();
        continue;
      }
      value += advance();
    }
    addError('PS1001', 'String literal não fechada (fim de arquivo).', startLine, startCol);
    pushToken(TokenKind.String, src.slice(startOffset, pos), startLine, startCol, startOffset, value);
  };

  const scanNumber = (startLine: number, startCol: number, startOffset: number, firstChar: string) => {
    let raw = firstChar;
    if (firstChar === '0' && (peek() === 'x' || peek() === 'X')) {
      raw += advance();
      while (pos < len && (isHexDigit(peek()) || peek() === '_')) {
        const c = advance();
        if (c !== '_') raw += c;
      }
      const num = Number.parseInt(raw.slice(2), 16);
      if (Number.isNaN(num)) {
        addError('PS1003', `Literal hexadecimal inválido: "${raw}".`, startLine, startCol);
        pushToken(TokenKind.Number, src.slice(startOffset, pos), startLine, startCol, startOffset, 0);
        return;
      }
      pushToken(TokenKind.Number, src.slice(startOffset, pos), startLine, startCol, startOffset, num);
      return;
    }

    if (firstChar === '0' && (peek() === 'b' || peek() === 'B')) {
      raw += advance();
      while (pos < len && (peek() === '0' || peek() === '1' || peek() === '_')) {
        const c = advance();
        if (c !== '_') raw += c;
      }
      const num = Number.parseInt(raw.slice(2), 2);
      if (Number.isNaN(num)) {
        addError('PS1003', `Literal binário inválido: "${raw}".`, startLine, startCol);
        pushToken(TokenKind.Number, src.slice(startOffset, pos), startLine, startCol, startOffset, 0);
        return;
      }
      pushToken(TokenKind.Number, src.slice(startOffset, pos), startLine, startCol, startOffset, num);
      return;
    }

    while (pos < len && (isDigit(peek()) || peek() === '_')) {
      const c = advance();
      if (c !== '_') raw += c;
    }

    // Decimal fraction — avoid consuming range operator `..`
    if (peek() === '.' && isDigit(peek(1))) {
      raw += advance(); // '.'
      while (pos < len && (isDigit(peek()) || peek() === '_')) {
        const c = advance();
        if (c !== '_') raw += c;
      }
    }

    // Scientific exponent
    if (peek() === 'e' || peek() === 'E') {
      raw += advance();
      if (peek() === '+' || peek() === '-') raw += advance();
      if (!isDigit(peek())) {
        addError('PS1004', `Expoente numérico inválido em "${raw}".`, startLine, startCol);
      } else {
        while (pos < len && isDigit(peek())) raw += advance();
      }
    }

    const num = Number(raw);
    pushToken(TokenKind.Number, src.slice(startOffset, pos), startLine, startCol, startOffset, Number.isFinite(num) ? num : 0);
  };

  while (pos < len) {
    const ch = peek();

    // Whitespace
    if (ch === ' ' || ch === '\t' || ch === '\v' || ch === '\f') {
      advance();
      continue;
    }
    if (ch === '\n') {
      hadNewline = true;
      advance();
      continue;
    }

    // Comments
    if (ch === '/' && peek(1) === '/') {
      while (pos < len && peek() !== '\n') advance();
      continue;
    }
    if (ch === '/' && peek(1) === '*') {
      const startL = line;
      const startC = col;
      advance();
      advance();
      let closed = false;
      while (pos < len) {
        if (peek() === '*' && peek(1) === '/') {
          advance();
          advance();
          closed = true;
          break;
        }
        if (peek() === '\n') hadNewline = true;
        advance();
      }
      if (!closed) {
        addError('PS1005', 'Comentário de bloco /* ... */ não fechado.', startL, startC);
      }
      continue;
    }

    const startLine = line;
    const startCol = col;
    const startOffset = pos;
    const c = advance();

    // Strings & Templates
    if (c === '"' || c === "'") {
      scanString(c, startLine, startCol, startOffset);
      continue;
    }
    if (c === '`') {
      scanTemplate(true, startLine, startCol, startOffset);
      continue;
    }

    // Numbers
    if (isDigit(c)) {
      scanNumber(startLine, startCol, startOffset, c);
      continue;
    }

    // Identifiers & keywords
    if (isAlpha(c)) {
      while (pos < len && isAlphaNumeric(peek())) advance();
      const lexeme = src.slice(startOffset, pos);
      const kw = PS_KEYWORDS_MAP[lexeme];
      if (kw !== undefined) {
        const lit = kw === TokenKind.True ? true : kw === TokenKind.False ? false : kw === TokenKind.Null ? null : undefined;
        pushToken(kw, lexeme, startLine, startCol, startOffset, lit);
      } else {
        pushToken(TokenKind.Identifier, lexeme, startLine, startCol, startOffset);
      }
      continue;
    }

    // Closing brace may resume template string interpolation
    if (c === '}') {
      if (templateStack.length > 0) {
        const top = templateStack[templateStack.length - 1];
        if (top.depth === 0) {
          templateStack.pop();
          scanTemplate(false, startLine, startCol, startOffset);
          continue;
        }
        top.depth--;
      }
      pushToken(TokenKind.RBrace, '}', startLine, startCol, startOffset);
      continue;
    }

    if (c === '{') {
      if (templateStack.length > 0) {
        templateStack[templateStack.length - 1].depth++;
      }
      pushToken(TokenKind.LBrace, '{', startLine, startCol, startOffset);
      continue;
    }

    // Single & multi-char operators/delimiters
    switch (c) {
      case '(': pushToken(TokenKind.LParen, '(', startLine, startCol, startOffset); break;
      case ')': pushToken(TokenKind.RParen, ')', startLine, startCol, startOffset); break;
      case '[': pushToken(TokenKind.LBracket, '[', startLine, startCol, startOffset); break;
      case ']': pushToken(TokenKind.RBracket, ']', startLine, startCol, startOffset); break;
      case ',': pushToken(TokenKind.Comma, ',', startLine, startCol, startOffset); break;
      case ':': pushToken(TokenKind.Colon, ':', startLine, startCol, startOffset); break;
      case ';': pushToken(TokenKind.Semicolon, ';', startLine, startCol, startOffset); break;
      case '.':
        if (match('.')) pushToken(TokenKind.DotDot, '..', startLine, startCol, startOffset);
        else pushToken(TokenKind.Dot, '.', startLine, startCol, startOffset);
        break;
      case '?':
        if (match('.')) pushToken(TokenKind.QuestionDot, '?.', startLine, startCol, startOffset);
        else if (match('?')) pushToken(TokenKind.Nullish, '??', startLine, startCol, startOffset);
        else pushToken(TokenKind.Question, '?', startLine, startCol, startOffset);
        break;
      case '+':
        if (match('+')) pushToken(TokenKind.PlusPlus, '++', startLine, startCol, startOffset);
        else if (match('=')) pushToken(TokenKind.PlusEq, '+=', startLine, startCol, startOffset);
        else pushToken(TokenKind.Plus, '+', startLine, startCol, startOffset);
        break;
      case '-':
        if (match('-')) pushToken(TokenKind.MinusMinus, '--', startLine, startCol, startOffset);
        else if (match('=')) pushToken(TokenKind.MinusEq, '-=', startLine, startCol, startOffset);
        else pushToken(TokenKind.Minus, '-', startLine, startCol, startOffset);
        break;
      case '*':
        if (match('*')) pushToken(TokenKind.StarStar, '**', startLine, startCol, startOffset);
        else if (match('=')) pushToken(TokenKind.StarEq, '*=', startLine, startCol, startOffset);
        else pushToken(TokenKind.Star, '*', startLine, startCol, startOffset);
        break;
      case '/':
        if (match('=')) pushToken(TokenKind.SlashEq, '/=', startLine, startCol, startOffset);
        else pushToken(TokenKind.Slash, '/', startLine, startCol, startOffset);
        break;
      case '%':
        if (match('=')) pushToken(TokenKind.PercentEq, '%=', startLine, startCol, startOffset);
        else pushToken(TokenKind.Percent, '%', startLine, startCol, startOffset);
        break;
      case '=':
        if (match('=')) {
          // Accept === gracefully as ==
          match('=');
          pushToken(TokenKind.Eq, '==', startLine, startCol, startOffset);
        } else if (match('>')) {
          pushToken(TokenKind.Arrow, '=>', startLine, startCol, startOffset);
        } else {
          pushToken(TokenKind.Assign, '=', startLine, startCol, startOffset);
        }
        break;
      case '!':
        if (match('=')) {
          match('=');
          pushToken(TokenKind.Neq, '!=', startLine, startCol, startOffset);
        } else {
          pushToken(TokenKind.Bang, '!', startLine, startCol, startOffset);
        }
        break;
      case '<':
        if (match('=')) pushToken(TokenKind.Lte, '<=', startLine, startCol, startOffset);
        else pushToken(TokenKind.Lt, '<', startLine, startCol, startOffset);
        break;
      case '>':
        if (match('=')) pushToken(TokenKind.Gte, '>=', startLine, startCol, startOffset);
        else pushToken(TokenKind.Gt, '>', startLine, startCol, startOffset);
        break;
      case '&':
        if (match('&')) pushToken(TokenKind.AmpAmp, '&&', startLine, startCol, startOffset);
        else {
          addError('PS1006', 'Operador "&" inválido. Use "&&" ou "and" para E lógico.', startLine, startCol);
          pushToken(TokenKind.Invalid, c, startLine, startCol, startOffset);
        }
        break;
      case '|':
        if (match('|')) pushToken(TokenKind.PipePipe, '||', startLine, startCol, startOffset);
        else {
          addError('PS1007', 'Operador "|" inválido. Use "||" ou "or" para OU lógico.', startLine, startCol);
          pushToken(TokenKind.Invalid, c, startLine, startCol, startOffset);
        }
        break;
      default:
        addError('PS1008', `Caractere inesperado "${c}".`, startLine, startCol);
        pushToken(TokenKind.Invalid, c, startLine, startCol, startOffset);
        break;
    }
  }

  pushToken(TokenKind.EOF, '', line, col, pos);
  return { tokens, diagnostics };
}
