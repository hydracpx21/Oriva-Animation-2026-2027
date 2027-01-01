/**
 * PRISM Script (PS) — Recursive-Descent Parser with Error Recovery.
 * Parses tokens into a typed AST with precise line/col spans.
 */

import type {
  AssignOp,
  BlockStmt,
  ClassDecl,
  ClassFieldNode,
  ClassMethodNode,
  EventDecl,
  ExportDecl,
  Expr,
  FnDecl,
  ImportDecl,
  ImportSpecifier,
  MemberExpr,
  ParamNode,
  Program,
  Stmt,
  TypeAnnotation,
  VarDecl,
} from './ast';
import { TokenKind, type PsDiagnostic, type Token } from './tokens';

export interface ParseResult {
  program: Program;
  diagnostics: PsDiagnostic[];
}

class ParseAbort extends Error {}

export function parsePrismScript(tokens: Token[], initialDiagnostics: PsDiagnostic[] = []): ParseResult {
  const diagnostics: PsDiagnostic[] = [...initialDiagnostics];
  let current = 0;

  const peek = (offset = 0): Token => {
    const idx = current + offset;
    if (idx >= tokens.length) return tokens[tokens.length - 1];
    return tokens[idx];
  };

  const previous = (): Token => tokens[Math.max(0, current - 1)];
  const isAtEnd = (): boolean => peek().kind === TokenKind.EOF;

  const advance = (): Token => {
    if (!isAtEnd()) current++;
    return previous();
  };

  const check = (kind: TokenKind): boolean => peek().kind === kind;

  const match = (...kinds: TokenKind[]): boolean => {
    for (const k of kinds) {
      if (check(k)) {
        advance();
        return true;
      }
    }
    return false;
  };

  const errorAt = (tok: Token, code: string, message: string) => {
    diagnostics.push({
      severity: 'error',
      code,
      message,
      line: tok.line,
      col: tok.col,
      phase: 'parse',
    });
  };

  const consume = (kind: TokenKind, code: string, message: string): Token => {
    if (check(kind)) return advance();
    const tok = peek();
    errorAt(tok, code, message);
    throw new ParseAbort(message);
  };

  const consumeSemicolonOptional = () => {
    while (match(TokenKind.Semicolon)) { /* consume explicit semicolons */ }
  };

  const synchronize = () => {
    advance();
    while (!isAtEnd()) {
      if (previous().kind === TokenKind.Semicolon) return;
      if (previous().kind === TokenKind.RBrace) return;
      switch (peek().kind) {
        case TokenKind.Let:
        case TokenKind.Const:
        case TokenKind.Var:
        case TokenKind.Fn:
        case TokenKind.Class:
        case TokenKind.Import:
        case TokenKind.Export:
        case TokenKind.Event:
        case TokenKind.On:
        case TokenKind.If:
        case TokenKind.For:
        case TokenKind.While:
        case TokenKind.Do:
        case TokenKind.Return:
        case TokenKind.Try:
        case TokenKind.Throw:
          return;
      }
      advance();
    }
  };

  const parseTypeAnnotation = (): TypeAnnotation | undefined => {
    if (!match(TokenKind.Colon)) return undefined;
    const nameTok = peek();
    if (!check(TokenKind.Identifier) && !check(TokenKind.Null)) {
      errorAt(nameTok, 'PS2001', `Tipo esperado após ":", encontrado "${nameTok.lexeme || 'EOF'}".`);
      return undefined;
    }
    advance();
    let generic: string | undefined;
    if (match(TokenKind.Lt)) {
      if (check(TokenKind.Identifier)) {
        generic = advance().lexeme;
      }
      // Allow nested generic or closing >
      while (!isAtEnd() && !check(TokenKind.Gt)) advance();
      match(TokenKind.Gt);
    }
    const optional = match(TokenKind.Question);
    return { name: nameTok.lexeme, generic, optional };
  };

  const parseParamList = (): ParamNode[] => {
    const params: ParamNode[] = [];
    if (!check(TokenKind.RParen)) {
      do {
        if (check(TokenKind.RParen)) break;
        const tok = consume(TokenKind.Identifier, 'PS2002', 'Nome de parâmetro esperado.');
        const type = parseTypeAnnotation();
        let defaultValue: Expr | undefined;
        if (match(TokenKind.Assign)) {
          defaultValue = parseExpression();
        }
        params.push({ name: tok.lexeme, type, defaultValue, line: tok.line, col: tok.col });
      } while (match(TokenKind.Comma));
    }
    consume(TokenKind.RParen, 'PS2003', 'Esperado ")" para fechar lista de parâmetros.');
    return params;
  };

  const parseBlock = (): BlockStmt => {
    const open = consume(TokenKind.LBrace, 'PS2004', 'Esperado "{" para iniciar bloco.');
    const statements: Stmt[] = [];
    while (!check(TokenKind.RBrace) && !isAtEnd()) {
      const s = parseDeclaration();
      if (s) statements.push(s);
    }
    consume(TokenKind.RBrace, 'PS2005', 'Esperado "}" para fechar bloco.');
    return { kind: 'BlockStmt', statements, line: open.line, col: open.col };
  };

  const parseVarDecl = (isConst: boolean, startTok: Token): VarDecl => {
    const nameTok = consume(TokenKind.Identifier, 'PS2006', 'Nome de variável esperado.');
    const type = parseTypeAnnotation();
    let init: Expr | null = null;
    if (match(TokenKind.Assign)) {
      init = parseExpression();
    } else if (isConst) {
      errorAt(nameTok, 'PS2007', `Constante "${nameTok.lexeme}" precisa ser inicializada.`);
    }
    consumeSemicolonOptional();
    return {
      kind: 'VarDecl',
      name: nameTok.lexeme,
      isConst,
      type,
      init,
      line: startTok.line,
      col: startTok.col,
    };
  };

  const parseFnDecl = (startTok: Token): FnDecl => {
    const nameTok = consume(TokenKind.Identifier, 'PS2008', 'Nome da função esperado após "fn".');
    consume(TokenKind.LParen, 'PS2009', 'Esperado "(" após o nome da função.');
    const params = parseParamList();
    const returnType = parseTypeAnnotation();
    const body = parseBlock();
    return {
      kind: 'FnDecl',
      name: nameTok.lexeme,
      params,
      returnType,
      body,
      line: startTok.line,
      col: startTok.col,
    };
  };

  const parseClassDecl = (startTok: Token): ClassDecl => {
    const nameTok = consume(TokenKind.Identifier, 'PS2010', 'Nome da classe esperado após "class".');
    let superClass: string | null = null;
    if (match(TokenKind.Extends)) {
      const sup = consume(TokenKind.Identifier, 'PS2011', 'Nome da superclasse esperado após "extends".');
      superClass = sup.lexeme;
    }
    consume(TokenKind.LBrace, 'PS2012', 'Esperado "{" no corpo da classe.');
    const methods: ClassMethodNode[] = [];
    const fields: ClassFieldNode[] = [];

    while (!check(TokenKind.RBrace) && !isAtEnd()) {
      if (match(TokenKind.Semicolon)) continue;
      const isStatic = match(TokenKind.Static);
      match(TokenKind.Fn); // allow optional `fn` prefix on class methods
      if (match(TokenKind.Let, TokenKind.Var)) {
        const fTok = consume(TokenKind.Identifier, 'PS2013', 'Nome de campo da classe esperado.');
        const fType = parseTypeAnnotation();
        let fInit: Expr | null = null;
        if (match(TokenKind.Assign)) fInit = parseExpression();
        consumeSemicolonOptional();
        fields.push({ name: fTok.lexeme, isStatic, type: fType, init: fInit, line: fTok.line, col: fTok.col });
        continue;
      }
      const memberTok = consume(TokenKind.Identifier, 'PS2014', 'Nome de método ou campo esperado na classe.');
      if (match(TokenKind.LParen)) {
        const params = parseParamList();
        const returnType = parseTypeAnnotation();
        const body = parseBlock();
        methods.push({
          name: memberTok.lexeme,
          isStatic,
          params,
          returnType,
          body,
          line: memberTok.line,
          col: memberTok.col,
        });
      } else {
        const fType = parseTypeAnnotation();
        let fInit: Expr | null = null;
        if (match(TokenKind.Assign)) fInit = parseExpression();
        consumeSemicolonOptional();
        fields.push({ name: memberTok.lexeme, isStatic, type: fType, init: fInit, line: memberTok.line, col: memberTok.col });
      }
    }

    consume(TokenKind.RBrace, 'PS2015', 'Esperado "}" ao final da classe.');
    return {
      kind: 'ClassDecl',
      name: nameTok.lexeme,
      superClass,
      methods,
      fields,
      line: startTok.line,
      col: startTok.col,
    };
  };

  const parseImportDecl = (startTok: Token): ImportDecl => {
    let namespaceAlias: string | null = null;
    let defaultImport: string | null = null;
    const specifiers: ImportSpecifier[] = [];

    if (match(TokenKind.Star)) {
      consume(TokenKind.As, 'PS2016', 'Esperado "as" após "import *".');
      namespaceAlias = consume(TokenKind.Identifier, 'PS2017', 'Nome de namespace esperado.').lexeme;
    } else if (match(TokenKind.LBrace)) {
      if (!check(TokenKind.RBrace)) {
        do {
          if (check(TokenKind.RBrace)) break;
          const impTok = consume(TokenKind.Identifier, 'PS2018', 'Nome do símbolo importado esperado.');
          let local = impTok.lexeme;
          if (match(TokenKind.As)) {
            local = consume(TokenKind.Identifier, 'PS2019', 'Alias esperado após "as".').lexeme;
          }
          specifiers.push({ imported: impTok.lexeme, local });
        } while (match(TokenKind.Comma));
      }
      consume(TokenKind.RBrace, 'PS2020', 'Esperado "}" na lista de importação.');
    } else if (check(TokenKind.Identifier)) {
      defaultImport = advance().lexeme;
      if (match(TokenKind.Comma) && match(TokenKind.LBrace)) {
        if (!check(TokenKind.RBrace)) {
          do {
            if (check(TokenKind.RBrace)) break;
            const impTok = consume(TokenKind.Identifier, 'PS2018', 'Nome do símbolo importado esperado.');
            let local = impTok.lexeme;
            if (match(TokenKind.As)) {
              local = consume(TokenKind.Identifier, 'PS2019', 'Alias esperado após "as".').lexeme;
            }
            specifiers.push({ imported: impTok.lexeme, local });
          } while (match(TokenKind.Comma));
        }
        consume(TokenKind.RBrace, 'PS2020', 'Esperado "}" na lista de importação.');
      }
    }

    consume(TokenKind.From, 'PS2021', 'Esperado "from" na declaração de importação.');
    const srcTok = consume(TokenKind.String, 'PS2022', 'Caminho de módulo (string) esperado após "from".');
    consumeSemicolonOptional();
    return {
      kind: 'ImportDecl',
      source: String(srcTok.literal ?? ''),
      namespaceAlias,
      defaultImport,
      specifiers,
      line: startTok.line,
      col: startTok.col,
    };
  };

  const parseEventDecl = (startTok: Token): EventDecl => {
    const nameTok = consume(TokenKind.Identifier, 'PS2023', 'Nome do evento esperado após "event".');
    let params: ParamNode[] = [];
    if (match(TokenKind.LParen)) {
      params = parseParamList();
    }
    consumeSemicolonOptional();
    return {
      kind: 'EventDecl',
      name: nameTok.lexeme,
      params,
      line: startTok.line,
      col: startTok.col,
    };
  };

  const parseExportDecl = (startTok: Token): ExportDecl => {
    let declaration: VarDecl | FnDecl | ClassDecl | EventDecl;
    if (match(TokenKind.Let, TokenKind.Var)) {
      declaration = parseVarDecl(false, previous());
    } else if (match(TokenKind.Const)) {
      declaration = parseVarDecl(true, previous());
    } else if (match(TokenKind.Fn)) {
      declaration = parseFnDecl(previous());
    } else if (match(TokenKind.Class)) {
      declaration = parseClassDecl(previous());
    } else if (match(TokenKind.Event)) {
      declaration = parseEventDecl(previous());
    } else {
      const tok = peek();
      errorAt(tok, 'PS2024', 'Esperado let, const, fn, class ou event após "export".');
      throw new ParseAbort('Invalid export');
    }
    return {
      kind: 'ExportDecl',
      declaration,
      line: startTok.line,
      col: startTok.col,
    };
  };

  const parseIfStmt = (startTok: Token): Stmt => {
    const hasParen = match(TokenKind.LParen);
    const condition = parseExpression();
    if (hasParen) consume(TokenKind.RParen, 'PS2025', 'Esperado ")" após condição do "if".');
    const thenBranch = parseStatement();
    let elseBranch: Stmt | null = null;
    if (match(TokenKind.Elif)) {
      elseBranch = parseIfStmt(previous());
    } else if (match(TokenKind.Else)) {
      elseBranch = parseStatement();
    }
    return { kind: 'IfStmt', condition, thenBranch, elseBranch, line: startTok.line, col: startTok.col };
  };

  const parseForStmt = (startTok: Token): Stmt => {
    const hasParen = match(TokenKind.LParen);

    // Check `for (let x in iterable)` or `for x in iterable`
    if (check(TokenKind.Let) || check(TokenKind.Const) || check(TokenKind.Var)) {
      const declKw = advance();
      const varTok = consume(TokenKind.Identifier, 'PS2026', 'Nome de variável esperado no loop "for".');
      if (match(TokenKind.In)) {
        const iterable = parseExpression();
        if (hasParen) consume(TokenKind.RParen, 'PS2027', 'Esperado ")" após cabeçalho do "for..in".');
        const body = parseStatement();
        return { kind: 'ForInStmt', varName: varTok.lexeme, iterable, body, line: startTok.line, col: startTok.col };
      }
      // Classic C-style `for (let i = 0; i < n; i++)`
      const type = parseTypeAnnotation();
      let initExpr: Expr | null = null;
      if (match(TokenKind.Assign)) initExpr = parseExpression();
      consume(TokenKind.Semicolon, 'PS2028', 'Esperado ";" após inicialização do "for".');
      const condition = check(TokenKind.Semicolon) ? null : parseExpression();
      consume(TokenKind.Semicolon, 'PS2029', 'Esperado ";" após condição do "for".');
      const update = (hasParen ? check(TokenKind.RParen) : check(TokenKind.LBrace)) ? null : parseExpression();
      if (hasParen) consume(TokenKind.RParen, 'PS2030', 'Esperado ")" após atualização do "for".');
      const body = parseStatement();
      const init: VarDecl = {
        kind: 'VarDecl',
        name: varTok.lexeme,
        isConst: declKw.kind === TokenKind.Const,
        type,
        init: initExpr,
        line: declKw.line,
        col: declKw.col,
      };
      return { kind: 'ForStmt', init, condition, update, body, line: startTok.line, col: startTok.col };
    }

    // Check `for item in iterable` (no let)
    if (check(TokenKind.Identifier) && peek(1).kind === TokenKind.In) {
      const varTok = advance();
      advance(); // 'in'
      const iterable = parseExpression();
      if (hasParen) consume(TokenKind.RParen, 'PS2027', 'Esperado ")" após cabeçalho do "for..in".');
      const body = parseStatement();
      return { kind: 'ForInStmt', varName: varTok.lexeme, iterable, body, line: startTok.line, col: startTok.col };
    }

    // General C-style `for (init; cond; update)`
    const init = check(TokenKind.Semicolon) ? null : parseExpression();
    consume(TokenKind.Semicolon, 'PS2028', 'Esperado ";" após inicialização do "for".');
    const condition = check(TokenKind.Semicolon) ? null : parseExpression();
    consume(TokenKind.Semicolon, 'PS2029', 'Esperado ";" após condição do "for".');
    const update = (hasParen ? check(TokenKind.RParen) : check(TokenKind.LBrace)) ? null : parseExpression();
    if (hasParen) consume(TokenKind.RParen, 'PS2030', 'Esperado ")" após atualização do "for".');
    const body = parseStatement();
    return { kind: 'ForStmt', init, condition, update, body, line: startTok.line, col: startTok.col };
  };

  const parseDeclaration = (): Stmt | null => {
    try {
      if (match(TokenKind.Semicolon)) {
        return { kind: 'EmptyStmt', line: previous().line, col: previous().col };
      }
      if (match(TokenKind.Export)) return parseExportDecl(previous());
      if (match(TokenKind.Import)) return parseImportDecl(previous());
      if (match(TokenKind.Class)) return parseClassDecl(previous());
      if (match(TokenKind.Event)) return parseEventDecl(previous());
      if (match(TokenKind.Let, TokenKind.Var)) return parseVarDecl(false, previous());
      if (match(TokenKind.Const)) return parseVarDecl(true, previous());
      if (check(TokenKind.Fn) && peek(1).kind === TokenKind.Identifier) {
        return parseFnDecl(advance());
      }
      return parseStatement();
    } catch (err) {
      if (err instanceof ParseAbort) {
        synchronize();
        return null;
      }
      throw err;
    }
  };

  const parseStatement = (): Stmt => {
    if (check(TokenKind.LBrace)) return parseBlock();
    if (match(TokenKind.If)) return parseIfStmt(previous());
    if (match(TokenKind.While)) {
      const startTok = previous();
      const hasParen = match(TokenKind.LParen);
      const condition = parseExpression();
      if (hasParen) consume(TokenKind.RParen, 'PS2031', 'Esperado ")" após condição do "while".');
      const body = parseStatement();
      return { kind: 'WhileStmt', condition, body, line: startTok.line, col: startTok.col };
    }
    if (match(TokenKind.Do)) {
      const startTok = previous();
      const body = parseStatement();
      consume(TokenKind.While, 'PS2032', 'Esperado "while" após bloco "do".');
      const hasParen = match(TokenKind.LParen);
      const condition = parseExpression();
      if (hasParen) consume(TokenKind.RParen, 'PS2033', 'Esperado ")" após condição do "do..while".');
      consumeSemicolonOptional();
      return { kind: 'DoWhileStmt', body, condition, line: startTok.line, col: startTok.col };
    }
    if (match(TokenKind.For)) return parseForStmt(previous());
    if (match(TokenKind.On)) {
      const startTok = previous();
      let eventName = '';
      if (check(TokenKind.String)) {
        eventName = String(advance().literal ?? '');
      } else {
        eventName = consume(TokenKind.Identifier, 'PS2034', 'Nome do evento esperado após "on".').lexeme;
      }
      let params: ParamNode[] = [];
      if (match(TokenKind.LParen)) params = parseParamList();
      const body = parseBlock();
      return { kind: 'OnEventStmt', eventName, params, body, line: startTok.line, col: startTok.col };
    }
    if (match(TokenKind.Return)) {
      const tok = previous();
      let value: Expr | null = null;
      if (
        !check(TokenKind.Semicolon) &&
        !check(TokenKind.RBrace) &&
        !isAtEnd() &&
        !peek().hadNewlineBefore
      ) {
        value = parseExpression();
      }
      consumeSemicolonOptional();
      return { kind: 'ReturnStmt', value, line: tok.line, col: tok.col };
    }
    if (match(TokenKind.Break)) {
      const tok = previous();
      consumeSemicolonOptional();
      return { kind: 'BreakStmt', line: tok.line, col: tok.col };
    }
    if (match(TokenKind.Continue)) {
      const tok = previous();
      consumeSemicolonOptional();
      return { kind: 'ContinueStmt', line: tok.line, col: tok.col };
    }
    if (match(TokenKind.Throw)) {
      const tok = previous();
      const argument = parseExpression();
      consumeSemicolonOptional();
      return { kind: 'ThrowStmt', argument, line: tok.line, col: tok.col };
    }
    if (match(TokenKind.Try)) {
      const tok = previous();
      const tryBlock = parseBlock();
      consume(TokenKind.Catch, 'PS2035', 'Esperado "catch" após bloco "try".');
      let catchParam: string | null = null;
      if (match(TokenKind.LParen)) {
        catchParam = consume(TokenKind.Identifier, 'PS2036', 'Nome da variável de erro esperado no "catch".').lexeme;
        consume(TokenKind.RParen, 'PS2037', 'Esperado ")" após variável do "catch".');
      }
      const catchBlock = parseBlock();
      return { kind: 'TryStmt', tryBlock, catchParam, catchBlock, line: tok.line, col: tok.col };
    }

    const startTok = peek();
    const expression = parseExpression();
    consumeSemicolonOptional();
    return { kind: 'ExprStmt', expression, line: startTok.line, col: startTok.col };
  };

  // ── Expressions (precedence climbing) ─────────────────────────────────

  const parseExpression = (): Expr => parseAssignment();

  const parseAssignment = (): Expr => {
    const expr = parseTernary();
    if (match(TokenKind.Assign, TokenKind.PlusEq, TokenKind.MinusEq, TokenKind.StarEq, TokenKind.SlashEq, TokenKind.PercentEq)) {
      const opTok = previous();
      const value = parseAssignment();
      if (expr.kind === 'IdentifierExpr' || expr.kind === 'MemberExpr' || expr.kind === 'IndexExpr') {
        return {
          kind: 'AssignExpr',
          target: expr,
          op: opTok.lexeme as AssignOp,
          value,
          line: opTok.line,
          col: opTok.col,
        };
      }
      errorAt(opTok, 'PS2038', 'Alvo inválido para atribuição.');
    }
    return expr;
  };

  const parseTernary = (): Expr => {
    const cond = parseNullish();
    if (match(TokenKind.Question)) {
      const qTok = previous();
      const consequent = parseAssignment();
      consume(TokenKind.Colon, 'PS2039', 'Esperado ":" no operador ternário.');
      const alternate = parseAssignment();
      return { kind: 'TernaryExpr', condition: cond, consequent, alternate, line: qTok.line, col: qTok.col };
    }
    return cond;
  };

  const parseNullish = (): Expr => {
    let expr = parseOr();
    while (match(TokenKind.Nullish)) {
      const tok = previous();
      const right = parseOr();
      expr = { kind: 'NullishExpr', left: expr, right, line: tok.line, col: tok.col };
    }
    return expr;
  };

  const parseOr = (): Expr => {
    let expr = parseAnd();
    while (match(TokenKind.PipePipe, TokenKind.Or)) {
      const tok = previous();
      const right = parseAnd();
      expr = { kind: 'LogicalExpr', op: 'or', left: expr, right, line: tok.line, col: tok.col };
    }
    return expr;
  };

  const parseAnd = (): Expr => {
    let expr = parseEquality();
    while (match(TokenKind.AmpAmp, TokenKind.And)) {
      const tok = previous();
      const right = parseEquality();
      expr = { kind: 'LogicalExpr', op: 'and', left: expr, right, line: tok.line, col: tok.col };
    }
    return expr;
  };

  const parseEquality = (): Expr => {
    let expr = parseComparison();
    while (match(TokenKind.Eq, TokenKind.Neq)) {
      const op = previous();
      const right = parseComparison();
      expr = { kind: 'BinaryExpr', op: op.lexeme as '==' | '!=', left: expr, right, line: op.line, col: op.col };
    }
    return expr;
  };

  const parseComparison = (): Expr => {
    let expr = parseRange();
    while (match(TokenKind.Lt, TokenKind.Lte, TokenKind.Gt, TokenKind.Gte)) {
      const op = previous();
      const right = parseRange();
      expr = {
        kind: 'BinaryExpr',
        op: op.lexeme as '<' | '<=' | '>' | '>=',
        left: expr,
        right,
        line: op.line,
        col: op.col,
      };
    }
    return expr;
  };

  const parseRange = (): Expr => {
    const start = parseTerm();
    if (match(TokenKind.DotDot)) {
      const tok = previous();
      const end = parseTerm();
      return { kind: 'RangeExpr', start, end, line: tok.line, col: tok.col };
    }
    return start;
  };

  const parseTerm = (): Expr => {
    let expr = parseFactor();
    while (match(TokenKind.Plus, TokenKind.Minus)) {
      const op = previous();
      const right = parseFactor();
      expr = { kind: 'BinaryExpr', op: op.lexeme as '+' | '-', left: expr, right, line: op.line, col: op.col };
    }
    return expr;
  };

  const parseFactor = (): Expr => {
    let expr = parsePower();
    while (match(TokenKind.Star, TokenKind.Slash, TokenKind.Percent)) {
      const op = previous();
      const right = parsePower();
      expr = { kind: 'BinaryExpr', op: op.lexeme as '*' | '/' | '%', left: expr, right, line: op.line, col: op.col };
    }
    return expr;
  };

  const parsePower = (): Expr => {
    const expr = parseUnary();
    if (match(TokenKind.StarStar)) {
      const op = previous();
      const right = parsePower(); // right-associative
      return { kind: 'BinaryExpr', op: '**', left: expr, right, line: op.line, col: op.col };
    }
    return expr;
  };

  const parseUnary = (): Expr => {
    if (match(TokenKind.Minus, TokenKind.Plus, TokenKind.Bang, TokenKind.Not, TokenKind.Typeof)) {
      const op = previous();
      const operand = parseUnary();
      const mapped = op.kind === TokenKind.Bang ? '!' : op.kind === TokenKind.Not ? 'not' : (op.lexeme as '-' | '+' | 'typeof');
      return { kind: 'UnaryExpr', op: mapped, operand, line: op.line, col: op.col };
    }
    if (match(TokenKind.PlusPlus, TokenKind.MinusMinus)) {
      const op = previous();
      const target = parsePostfix();
      if (target.kind === 'IdentifierExpr' || target.kind === 'MemberExpr' || target.kind === 'IndexExpr') {
        return { kind: 'UpdateExpr', op: op.lexeme as '++' | '--', prefix: true, target, line: op.line, col: op.col };
      }
      errorAt(op, 'PS2040', `Operando inválido para "${op.lexeme}".`);
      return target;
    }
    if (match(TokenKind.New)) {
      const tok = previous();
      const callee = parseMemberOnly();
      let args: Expr[] = [];
      if (match(TokenKind.LParen)) {
        args = parseArgList();
      }
      return { kind: 'NewExpr', callee, args, line: tok.line, col: tok.col };
    }
    if (match(TokenKind.Emit)) {
      const tok = previous();
      const eventName = check(TokenKind.String)
        ? String(advance().literal ?? '')
        : consume(TokenKind.Identifier, 'PS2041', 'Nome do evento esperado após "emit".').lexeme;
      let args: Expr[] = [];
      if (match(TokenKind.LParen)) {
        args = parseArgList();
      }
      return { kind: 'EmitExpr', eventName, args, line: tok.line, col: tok.col };
    }
    return parsePostfix();
  };

  const parseArgList = (): Expr[] => {
    const args: Expr[] = [];
    if (!check(TokenKind.RParen)) {
      do {
        if (check(TokenKind.RParen)) break;
        args.push(parseExpression());
      } while (match(TokenKind.Comma));
    }
    consume(TokenKind.RParen, 'PS2042', 'Esperado ")" após argumentos da chamada.');
    return args;
  };

  const parseMemberOnly = (): Expr => {
    let expr = parsePrimary();
    while (true) {
      if (match(TokenKind.Dot, TokenKind.QuestionDot)) {
        const optional = previous().kind === TokenKind.QuestionDot;
        const prop = advance();
        if (prop.kind !== TokenKind.Identifier && !/^[a-zA-Z_]/.test(prop.lexeme)) {
          errorAt(prop, 'PS2043', 'Nome de propriedade esperado após ".". ');
        }
        expr = {
          kind: 'MemberExpr',
          object: expr,
          property: prop.lexeme,
          optional,
          line: prop.line,
          col: prop.col,
        };
      } else {
        break;
      }
    }
    return expr;
  };

  const parsePostfix = (): Expr => {
    let expr = parsePrimary();
    while (true) {
      if (match(TokenKind.LParen)) {
        if (peek(-1).hadNewlineBefore) {
          // Do not merge a new line starting with `(` as a call on the previous line
          current--;
          break;
        }
        const tok = previous();
        const args = parseArgList();
        expr = { kind: 'CallExpr', callee: expr, args, line: tok.line, col: tok.col };
      } else if (match(TokenKind.Dot, TokenKind.QuestionDot)) {
        const optional = previous().kind === TokenKind.QuestionDot;
        const propTok = advance();
        if (propTok.kind !== TokenKind.Identifier && !/^[a-zA-Z_]/.test(propTok.lexeme)) {
          errorAt(propTok, 'PS2043', 'Nome de propriedade esperado após ".". ');
        }
        const mem: MemberExpr = {
          kind: 'MemberExpr',
          object: expr,
          property: propTok.lexeme,
          optional,
          line: propTok.line,
          col: propTok.col,
        };
        expr = mem;
      } else if (match(TokenKind.LBracket)) {
        if (peek(-1).hadNewlineBefore) {
          current--;
          break;
        }
        const tok = previous();
        const index = parseExpression();
        consume(TokenKind.RBracket, 'PS2044', 'Esperado "]" após índice.');
        expr = { kind: 'IndexExpr', object: expr, index, line: tok.line, col: tok.col };
      } else if (match(TokenKind.PlusPlus, TokenKind.MinusMinus)) {
        const op = previous();
        if (expr.kind === 'IdentifierExpr' || expr.kind === 'MemberExpr' || expr.kind === 'IndexExpr') {
          expr = { kind: 'UpdateExpr', op: op.lexeme as '++' | '--', prefix: false, target: expr, line: op.line, col: op.col };
        } else {
          errorAt(op, 'PS2040', `Operando inválido para "${op.lexeme}".`);
        }
        break;
      } else {
        break;
      }
    }
    return expr;
  };

  const tryParseArrowFn = (): Expr | null => {
    const saved = current;
    const startTok = peek();
    if (!check(TokenKind.LParen)) return null;
    try {
      advance(); // '('
      const params: ParamNode[] = [];
      if (!check(TokenKind.RParen)) {
        do {
          if (check(TokenKind.RParen)) break;
          if (!check(TokenKind.Identifier)) {
            current = saved;
            return null;
          }
          const pTok = advance();
          const type = parseTypeAnnotation();
          let defaultValue: Expr | undefined;
          if (match(TokenKind.Assign)) defaultValue = parseExpression();
          params.push({ name: pTok.lexeme, type, defaultValue, line: pTok.line, col: pTok.col });
        } while (match(TokenKind.Comma));
      }
      if (!match(TokenKind.RParen)) {
        current = saved;
        return null;
      }
      const returnType = parseTypeAnnotation();
      if (!match(TokenKind.Arrow)) {
        current = saved;
        return null;
      }
      let body: BlockStmt;
      if (check(TokenKind.LBrace)) {
        body = parseBlock();
      } else {
        const expr = parseAssignment();
        body = {
          kind: 'BlockStmt',
          statements: [{ kind: 'ReturnStmt', value: expr, line: expr.line, col: expr.col }],
          line: expr.line,
          col: expr.col,
        };
      }
      return { kind: 'FnExpr', name: null, params, returnType, body, line: startTok.line, col: startTok.col };
    } catch {
      current = saved;
      return null;
    }
  };

  const parsePrimary = (): Expr => {
    if (match(TokenKind.Number, TokenKind.String, TokenKind.True, TokenKind.False, TokenKind.Null)) {
      const tok = previous();
      return {
        kind: 'LiteralExpr',
        value: tok.literal !== undefined ? tok.literal : null,
        line: tok.line,
        col: tok.col,
      };
    }

    if (match(TokenKind.TemplateNoSub)) {
      const tok = previous();
      return { kind: 'LiteralExpr', value: String(tok.literal ?? ''), line: tok.line, col: tok.col };
    }

    if (match(TokenKind.TemplateHead)) {
      const head = previous();
      const quasis: string[] = [String(head.literal ?? '')];
      const expressions: Expr[] = [];
      while (true) {
        expressions.push(parseExpression());
        if (match(TokenKind.TemplateMiddle)) {
          quasis.push(String(previous().literal ?? ''));
          continue;
        }
        const tail = consume(TokenKind.TemplateTail, 'PS2045', 'Esperado "}" e fim da template string.');
        quasis.push(String(tail.literal ?? ''));
        break;
      }
      return { kind: 'TemplateExpr', quasis, expressions, line: head.line, col: head.col };
    }

    if (match(TokenKind.This)) {
      const tok = previous();
      return { kind: 'ThisExpr', line: tok.line, col: tok.col };
    }

    if (match(TokenKind.Super)) {
      const tok = previous();
      if (match(TokenKind.Dot)) {
        const methodTok = consume(TokenKind.Identifier, 'PS2046', 'Nome de método esperado após "super.".');
        return { kind: 'SuperExpr', method: methodTok.lexeme, line: tok.line, col: tok.col };
      }
      // `super(...)` invokes parent constructor
      return { kind: 'SuperExpr', method: 'constructor', line: tok.line, col: tok.col };
    }

    if (match(TokenKind.Fn)) {
      const tok = previous();
      let name: string | null = null;
      if (check(TokenKind.Identifier)) name = advance().lexeme;
      consume(TokenKind.LParen, 'PS2009', 'Esperado "(" na expressão de função.');
      const params = parseParamList();
      const returnType = parseTypeAnnotation();
      const body = parseBlock();
      return { kind: 'FnExpr', name, params, returnType, body, line: tok.line, col: tok.col };
    }

    if (check(TokenKind.Identifier) && peek(1).kind === TokenKind.Arrow) {
      const pTok = advance();
      advance(); // '=>'
      let body: BlockStmt;
      if (check(TokenKind.LBrace)) {
        body = parseBlock();
      } else {
        const expr = parseAssignment();
        body = {
          kind: 'BlockStmt',
          statements: [{ kind: 'ReturnStmt', value: expr, line: expr.line, col: expr.col }],
          line: expr.line,
          col: expr.col,
        };
      }
      return {
        kind: 'FnExpr',
        name: null,
        params: [{ name: pTok.lexeme, line: pTok.line, col: pTok.col }],
        body,
        line: pTok.line,
        col: pTok.col,
      };
    }

    if (check(TokenKind.Identifier)) {
      const tok = advance();
      return { kind: 'IdentifierExpr', name: tok.lexeme, line: tok.line, col: tok.col };
    }

    if (check(TokenKind.LParen)) {
      const arrow = tryParseArrowFn();
      if (arrow) return arrow;
      advance();
      const expr = parseExpression();
      consume(TokenKind.RParen, 'PS2047', 'Esperado ")" para fechar expressão.');
      return expr;
    }

    if (match(TokenKind.LBracket)) {
      const tok = previous();
      const elements: Expr[] = [];
      if (!check(TokenKind.RBracket)) {
        do {
          if (check(TokenKind.RBracket)) break;
          elements.push(parseExpression());
        } while (match(TokenKind.Comma));
      }
      consume(TokenKind.RBracket, 'PS2048', 'Esperado "]" ao final do array.');
      return { kind: 'ArrayExpr', elements, line: tok.line, col: tok.col };
    }

    if (match(TokenKind.LBrace)) {
      const tok = previous();
      const properties: Array<{ key: string; value: Expr }> = [];
      if (!check(TokenKind.RBrace)) {
        do {
          if (check(TokenKind.RBrace)) break;
          let key = '';
          const keyTok = peek();
          if (match(TokenKind.String)) {
            key = String(keyTok.literal ?? '');
            consume(TokenKind.Colon, 'PS2049', 'Esperado ":" após chave string do objeto.');
            properties.push({ key, value: parseExpression() });
          } else if (match(TokenKind.Identifier)) {
            key = keyTok.lexeme;
            if (match(TokenKind.Colon)) {
              properties.push({ key, value: parseExpression() });
            } else {
              // Shorthand `{ x, y }`
              properties.push({ key, value: { kind: 'IdentifierExpr', name: key, line: keyTok.line, col: keyTok.col } });
            }
          } else {
            // Allow keyword property names like `{ class: "a" }` or `{ new: true }`
            const kwTok = advance();
            key = kwTok.lexeme;
            if (!key) {
              errorAt(kwTok, 'PS2050', 'Chave de objeto esperada.');
              throw new ParseAbort('Invalid object key');
            }
            consume(TokenKind.Colon, 'PS2049', 'Esperado ":" após chave do objeto.');
            properties.push({ key, value: parseExpression() });
          }
        } while (match(TokenKind.Comma));
      }
      consume(TokenKind.RBrace, 'PS2051', 'Esperado "}" ao final do objeto.');
      return { kind: 'ObjectExpr', properties, line: tok.line, col: tok.col };
    }

    const tok = peek();
    errorAt(tok, 'PS2052', `Expressão esperada, encontrado "${tok.lexeme || 'fim de arquivo'}".`);
    throw new ParseAbort('Expected expression');
  };

  const body: Stmt[] = [];
  while (!isAtEnd()) {
    const stmt = parseDeclaration();
    if (stmt) body.push(stmt);
  }

  return {
    program: { kind: 'Program', body },
    diagnostics,
  };
}
