import type { Declaration, Declarator } from './declarations.ts';
import type { Statement } from './parse.ts';

export interface Member {
  readonly key: string;
  readonly start: number;
  readonly end: number;
  /** The range a shape leaves out (SPEC §7.3). */
  readonly elision: { readonly start: number; readonly end: number } | undefined;
  readonly members: () => readonly Member[];
}

type Expression = NonNullable<Declarator['init']>;
type ObjectNode = Extract<Expression, { type: 'ObjectExpression' }>;
type ClassNode = Extract<Statement, { type: 'ClassDeclaration' }>;
type InterfaceNode = Extract<Statement, { type: 'TSInterfaceDeclaration' }>;
type TypeElement = InterfaceNode['body']['body'][number];
type PropertySignature = Extract<TypeElement, { type: 'TSPropertySignature' }>;
type ObjectMember = ObjectNode['properties'][number];
type ClassMember = ClassNode['body']['body'][number];

interface Key {
  readonly type: string;
  readonly name?: string;
  readonly value?: unknown;
}

// SPEC §6.3: a computed key and a private name give no Member
const keyOf = (key: Key, computed: boolean | null | undefined): string | undefined => {
  if (computed) return undefined;
  if (key.type === 'Identifier') return key.name;
  if (key.type === 'StringLiteral' || key.type === 'NumericLiteral') return String(key.value);
  return undefined;
};

// SPEC §6.3: `as`, `satisfies`, `!`, `<T>` and parentheses are peeled
function peel(expression: Expression | null | undefined): Expression | undefined {
  let node = expression;
  while (
    node?.type === 'TSAsExpression' ||
    node?.type === 'TSSatisfiesExpression' ||
    node?.type === 'TSNonNullExpression' ||
    node?.type === 'TSTypeAssertion' ||
    node?.type === 'ParenthesizedExpression'
  ) {
    node = node.expression;
  }
  return node ?? undefined;
}

const objectOf = (expression: Expression | null | undefined): ObjectNode | undefined => {
  const node = peel(expression);
  return node?.type === 'ObjectExpression' ? node : undefined;
};

interface Positioned {
  readonly start?: number | null;
  readonly end?: number | null;
}

const isFunction = (node: { readonly type: string } | null | undefined): boolean =>
  node?.type === 'ArrowFunctionExpression' || node?.type === 'FunctionExpression';

function create(
  key: string,
  node: Positioned,
  elided: Positioned | null | undefined,
  members: () => readonly Member[],
): Member {
  return {
    key,
    start: node.start!,
    end: node.end!,
    elision: elided ? { start: elided.start!, end: elided.end! } : undefined,
    members,
  };
}

const none = (): readonly Member[] => [];

function fromObject(node: ObjectNode | undefined): Member[] {
  return (node?.properties ?? []).flatMap((property: ObjectMember): Member[] => {
    if (property.type === 'SpreadElement') return [];
    const key = keyOf(property.key, property.computed);
    if (key === undefined) return [];
    if (property.type === 'ObjectMethod') {
      return [create(key, property, property.body, none)];
    }
    const value = property.value;
    const nested = () => fromObject(objectOf(value as Expression));
    return [
      create(
        key,
        property,
        isFunction(value) ? (value as { body: Positioned }).body : null,
        nested,
      ),
    ];
  });
}

function fromTypeElements(elements: readonly TypeElement[]): Member[] {
  return elements.flatMap((element): Member[] => {
    if (element.type !== 'TSPropertySignature' && element.type !== 'TSMethodSignature') return [];
    const key = keyOf(element.key, element.computed);
    if (key === undefined) return [];
    return [create(key, element, null, () => fromSignature(element))];
  });
}

function fromSignature(element: PropertySignature | TypeElement): Member[] {
  if (element.type !== 'TSPropertySignature') return [];
  const type = element.typeAnnotation?.typeAnnotation;
  return type?.type === 'TSTypeLiteral' ? fromTypeElements(type.members) : [];
}

function fromClass(node: ClassNode): Member[] {
  return node.body.body.flatMap((member: ClassMember): Member[] => {
    switch (member.type) {
      case 'ClassMethod':
      case 'TSDeclareMethod': {
        const key = keyOf(member.key, member.computed);
        const body = member.type === 'ClassMethod' ? member.body : null;
        return key === undefined ? [] : [create(key, member, body, none)];
      }
      case 'ClassProperty':
      case 'ClassAccessorProperty': {
        const key = keyOf(member.key, member.computed);
        const value = member.value as Expression | null | undefined;
        return key === undefined
          ? []
          : [create(key, member, null, () => fromObject(objectOf(value)))];
      }
      default:
        return [];
    }
  });
}

// SPEC §6.3
export function membersOf(declaration: Declaration): readonly Member[] {
  const { node } = declaration;
  switch (node.type) {
    case 'VariableDeclaration':
      return fromObject(objectOf(declaration.declarator?.init));
    case 'ClassDeclaration':
      return fromClass(node);
    case 'TSInterfaceDeclaration':
      return fromTypeElements(node.body.body);
    default:
      return [];
  }
}
