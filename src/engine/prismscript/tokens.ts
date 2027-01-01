/**
 * PRISM Script (PS) — Official Programming Language of PRISM ENGINE.
 * Token definitions, keyword table, and compiler diagnostic types.
 */

export enum TokenKind {
  // Literals
  Number = 'Number',
  String = 'String',
  TemplateHead = 'TemplateHead',     // `...${
  TemplateMiddle = 'TemplateMiddle', // }...${
  TemplateTail = 'TemplateTail',     // }...`
  TemplateNoSub = 'TemplateNoSub',   // `...`
  Identifier = 'Identifier',

  // Keywords
  Let = 'Let',
  Const = 'Const',
  Var = 'Var',
  Fn = 'Fn',
  Return = 'Return',
  Class = 'Class',
  Extends = 'Extends',
  Super = 'Super',
  This = 'This',
  New = 'New',
  Static = 'Static',
  Import = 'Import',
  Export = 'Export',
  From = 'From',
  As = 'As',
  If = 'If',
  Else = 'Else',
  Elif = 'Elif',
  For = 'For',
  In = 'In',
  While = 'While',
  Do = 'Do',
  Break = 'Break',
  Continue = 'Continue',
  Try = 'Try',
  Catch = 'Catch',
  Throw = 'Throw',
  Event = 'Event',
  On = 'On',
  Emit = 'Emit',
  True = 'True',
  False = 'False',
  Null = 'Null',
  And = 'And',
  Or = 'Or',
  Not = 'Not',
  Typeof = 'Typeof',

  // Punctuation & Delimiters
  LParen = 'LParen',         // (
  RParen = 'RParen',         // )
  LBrace = 'LBrace',         // {
  RBrace = 'RBrace',         // }
  LBracket = 'LBracket',     // [
  RBracket = 'RBracket',     // ]
  Comma = 'Comma',           // ,
  Dot = 'Dot',               // .
  DotDot = 'DotDot',         // ..
  Colon = 'Colon',           // :
  Semicolon = 'Semicolon',   // ;
  Question = 'Question',     // ?
  QuestionDot = 'QuestionDot', // ?.
  Nullish = 'Nullish',       // ??
  Arrow = 'Arrow',           // =>

  // Operators
  Plus = 'Plus',             // +
  Minus = 'Minus',           // -
  Star = 'Star',             // *
  StarStar = 'StarStar',     // **
  Slash = 'Slash',           // /
  Percent = 'Percent',       // %
  PlusPlus = 'PlusPlus',     // ++
  MinusMinus = 'MinusMinus', // --

  Assign = 'Assign',         // =
  PlusEq = 'PlusEq',         // +=
  MinusEq = 'MinusEq',       // -=
  StarEq = 'StarEq',         // *=
  SlashEq = 'SlashEq',       // /=
  PercentEq = 'PercentEq',   // %=

  Eq = 'Eq',                 // ==
  Neq = 'Neq',               // !=
  Lt = 'Lt',                 // <
  Lte = 'Lte',               // <=
  Gt = 'Gt',                 // >
  Gte = 'Gte',               // >=
  AmpAmp = 'AmpAmp',         // &&
  PipePipe = 'PipePipe',     // ||
  Bang = 'Bang',             // !

  // Special
  EOF = 'EOF',
  Invalid = 'Invalid',
}

export interface Token {
  kind: TokenKind;
  lexeme: string;
  literal?: string | number | boolean | null;
  line: number; // 1-based
  col: number;  // 1-based
  offset: number;
  end: number;
  hadNewlineBefore: boolean;
}

export type PsDiagnosticSeverity = 'error' | 'warning' | 'info';

export interface PsDiagnostic {
  severity: PsDiagnosticSeverity;
  code: string;
  message: string;
  line: number;
  col: number;
  phase: 'lex' | 'parse' | 'compile' | 'runtime';
}

export const PS_KEYWORDS_MAP: Record<string, TokenKind> = {
  let: TokenKind.Let,
  const: TokenKind.Const,
  var: TokenKind.Var,
  fn: TokenKind.Fn,
  return: TokenKind.Return,
  class: TokenKind.Class,
  extends: TokenKind.Extends,
  super: TokenKind.Super,
  this: TokenKind.This,
  new: TokenKind.New,
  static: TokenKind.Static,
  import: TokenKind.Import,
  export: TokenKind.Export,
  from: TokenKind.From,
  as: TokenKind.As,
  if: TokenKind.If,
  else: TokenKind.Else,
  elif: TokenKind.Elif,
  for: TokenKind.For,
  in: TokenKind.In,
  while: TokenKind.While,
  do: TokenKind.Do,
  break: TokenKind.Break,
  continue: TokenKind.Continue,
  try: TokenKind.Try,
  catch: TokenKind.Catch,
  throw: TokenKind.Throw,
  event: TokenKind.Event,
  on: TokenKind.On,
  emit: TokenKind.Emit,
  true: TokenKind.True,
  false: TokenKind.False,
  null: TokenKind.Null,
  and: TokenKind.And,
  or: TokenKind.Or,
  not: TokenKind.Not,
  typeof: TokenKind.Typeof,
};
