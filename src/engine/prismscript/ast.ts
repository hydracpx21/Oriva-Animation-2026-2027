/**
 * PRISM Script (PS) — Abstract Syntax Tree (AST) node definitions.
 */

export interface Span {
  line: number;
  col: number;
}

export interface TypeAnnotation {
  name: string;
  generic?: string;
  optional?: boolean;
}

export interface ParamNode extends Span {
  name: string;
  type?: TypeAnnotation;
  defaultValue?: Expr;
}

// ── Statements ──────────────────────────────────────────────────────────

export interface Program {
  kind: 'Program';
  body: Stmt[];
}

export type Stmt =
  | VarDecl
  | FnDecl
  | ClassDecl
  | ImportDecl
  | ExportDecl
  | EventDecl
  | OnEventStmt
  | IfStmt
  | WhileStmt
  | DoWhileStmt
  | ForStmt
  | ForInStmt
  | ReturnStmt
  | BreakStmt
  | ContinueStmt
  | ThrowStmt
  | TryStmt
  | BlockStmt
  | ExprStmt
  | EmptyStmt;

export interface VarDecl extends Span {
  kind: 'VarDecl';
  name: string;
  isConst: boolean;
  type?: TypeAnnotation;
  init: Expr | null;
}

export interface FnDecl extends Span {
  kind: 'FnDecl';
  name: string;
  params: ParamNode[];
  returnType?: TypeAnnotation;
  body: BlockStmt;
}

export interface ClassMethodNode extends Span {
  name: string;
  isStatic: boolean;
  params: ParamNode[];
  returnType?: TypeAnnotation;
  body: BlockStmt;
}

export interface ClassFieldNode extends Span {
  name: string;
  isStatic: boolean;
  type?: TypeAnnotation;
  init: Expr | null;
}

export interface ClassDecl extends Span {
  kind: 'ClassDecl';
  name: string;
  superClass: string | null;
  methods: ClassMethodNode[];
  fields: ClassFieldNode[];
}

export interface ImportSpecifier {
  imported: string;
  local: string;
}

export interface ImportDecl extends Span {
  kind: 'ImportDecl';
  source: string;
  namespaceAlias: string | null;
  defaultImport: string | null;
  specifiers: ImportSpecifier[];
}

export interface ExportDecl extends Span {
  kind: 'ExportDecl';
  declaration: VarDecl | FnDecl | ClassDecl | EventDecl;
}

export interface EventDecl extends Span {
  kind: 'EventDecl';
  name: string;
  params: ParamNode[];
}

export interface OnEventStmt extends Span {
  kind: 'OnEventStmt';
  eventName: string;
  params: ParamNode[];
  body: BlockStmt;
}

export interface IfStmt extends Span {
  kind: 'IfStmt';
  condition: Expr;
  thenBranch: Stmt;
  elseBranch: Stmt | null;
}

export interface WhileStmt extends Span {
  kind: 'WhileStmt';
  condition: Expr;
  body: Stmt;
}

export interface DoWhileStmt extends Span {
  kind: 'DoWhileStmt';
  body: Stmt;
  condition: Expr;
}

export interface ForStmt extends Span {
  kind: 'ForStmt';
  init: VarDecl | Expr | null;
  condition: Expr | null;
  update: Expr | null;
  body: Stmt;
}

export interface ForInStmt extends Span {
  kind: 'ForInStmt';
  varName: string;
  iterable: Expr;
  body: Stmt;
}

export interface ReturnStmt extends Span {
  kind: 'ReturnStmt';
  value: Expr | null;
}

export interface BreakStmt extends Span {
  kind: 'BreakStmt';
}

export interface ContinueStmt extends Span {
  kind: 'ContinueStmt';
}

export interface ThrowStmt extends Span {
  kind: 'ThrowStmt';
  argument: Expr;
}

export interface TryStmt extends Span {
  kind: 'TryStmt';
  tryBlock: BlockStmt;
  catchParam: string | null;
  catchBlock: BlockStmt;
}

export interface BlockStmt extends Span {
  kind: 'BlockStmt';
  statements: Stmt[];
}

export interface ExprStmt extends Span {
  kind: 'ExprStmt';
  expression: Expr;
}

export interface EmptyStmt extends Span {
  kind: 'EmptyStmt';
}

// ── Expressions ─────────────────────────────────────────────────────────

export type Expr =
  | LiteralExpr
  | TemplateExpr
  | IdentifierExpr
  | ThisExpr
  | SuperExpr
  | ArrayExpr
  | ObjectExpr
  | UnaryExpr
  | BinaryExpr
  | LogicalExpr
  | NullishExpr
  | RangeExpr
  | TernaryExpr
  | AssignExpr
  | UpdateExpr
  | CallExpr
  | MemberExpr
  | IndexExpr
  | NewExpr
  | FnExpr
  | EmitExpr;

export interface LiteralExpr extends Span {
  kind: 'LiteralExpr';
  value: number | string | boolean | null;
}

export interface TemplateExpr extends Span {
  kind: 'TemplateExpr';
  quasis: string[];
  expressions: Expr[];
}

export interface IdentifierExpr extends Span {
  kind: 'IdentifierExpr';
  name: string;
}

export interface ThisExpr extends Span {
  kind: 'ThisExpr';
}

export interface SuperExpr extends Span {
  kind: 'SuperExpr';
  method: string;
}

export interface ArrayExpr extends Span {
  kind: 'ArrayExpr';
  elements: Expr[];
}

export interface ObjectPropNode {
  key: string;
  value: Expr;
}

export interface ObjectExpr extends Span {
  kind: 'ObjectExpr';
  properties: ObjectPropNode[];
}

export interface UnaryExpr extends Span {
  kind: 'UnaryExpr';
  op: '-' | '!' | 'not' | 'typeof' | '+';
  operand: Expr;
}

export interface BinaryExpr extends Span {
  kind: 'BinaryExpr';
  op: '+' | '-' | '*' | '/' | '%' | '**' | '==' | '!=' | '<' | '<=' | '>' | '>=';
  left: Expr;
  right: Expr;
}

export interface LogicalExpr extends Span {
  kind: 'LogicalExpr';
  op: 'and' | 'or';
  left: Expr;
  right: Expr;
}

export interface NullishExpr extends Span {
  kind: 'NullishExpr';
  left: Expr;
  right: Expr;
}

export interface RangeExpr extends Span {
  kind: 'RangeExpr';
  start: Expr;
  end: Expr;
}

export interface TernaryExpr extends Span {
  kind: 'TernaryExpr';
  condition: Expr;
  consequent: Expr;
  alternate: Expr;
}

export type AssignOp = '=' | '+=' | '-=' | '*=' | '/=' | '%=';

export interface AssignExpr extends Span {
  kind: 'AssignExpr';
  target: IdentifierExpr | MemberExpr | IndexExpr;
  op: AssignOp;
  value: Expr;
}

export interface UpdateExpr extends Span {
  kind: 'UpdateExpr';
  op: '++' | '--';
  prefix: boolean;
  target: IdentifierExpr | MemberExpr | IndexExpr;
}

export interface CallExpr extends Span {
  kind: 'CallExpr';
  callee: Expr;
  args: Expr[];
}

export interface MemberExpr extends Span {
  kind: 'MemberExpr';
  object: Expr;
  property: string;
  optional?: boolean;
}

export interface IndexExpr extends Span {
  kind: 'IndexExpr';
  object: Expr;
  index: Expr;
}

export interface NewExpr extends Span {
  kind: 'NewExpr';
  callee: Expr;
  args: Expr[];
}

export interface FnExpr extends Span {
  kind: 'FnExpr';
  name: string | null;
  params: ParamNode[];
  returnType?: TypeAnnotation;
  body: BlockStmt;
}

export interface EmitExpr extends Span {
  kind: 'EmitExpr';
  eventName: string;
  args: Expr[];
}
