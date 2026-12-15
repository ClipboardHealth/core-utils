import type { ESTree } from "@oxlint/plugins";

export type RawStyleLiteral = string | number;

export interface RawStyleValue {
  property: string;
  node: ESTree.Node;
}

export interface RawStyleValueOptions {
  properties: ReadonlySet<string>;
  isAllowedValue: (value: RawStyleLiteral) => boolean;
}

const STYLE_CALLEE_NAMES = new Set(["styled", "css", "style", "styleVariants"]);
const STYLE_TYPE_NAMES = new Set(["SxProps", "CSSProperties"]);
const STYLE_VARIABLE_NAME_PATTERN = /sx|style|css/i;

export function findRawStyleValues(
  property: ESTree.Node,
  options: RawStyleValueOptions,
): RawStyleValue[] {
  if (property.type !== "Property" || property.parent.type !== "ObjectExpression") {
    return [];
  }

  const name = styleKeyName(property, options.properties);
  if (name === undefined || !isInStyleContext(property.parent)) {
    return [];
  }

  return collectRawLiterals(property.value, options).map((node) => ({ property: name, node }));
}

function styleKeyName(property: ESTree.Node, properties: ReadonlySet<string>): string | undefined {
  if (property.type !== "Property" || property.kind !== "init" || property.computed) {
    return undefined;
  }

  const { key } = property;
  const name =
    key.type === "Identifier"
      ? key.name
      : key.type === "Literal" && typeof key.value === "string"
        ? key.value
        : undefined;
  return name !== undefined && properties.has(name) ? name : undefined;
}

function collectRawLiterals(value: ESTree.Node, options: RawStyleValueOptions): ESTree.Node[] {
  switch (value.type) {
    case "Literal": {
      return isRawLiteral(value.value, options) ? [value] : [];
    }
    case "TemplateLiteral": {
      const [quasi] = value.quasis;
      return value.expressions.length === 0 &&
        quasi !== undefined &&
        isRawLiteral(quasi.value.cooked ?? quasi.value.raw, options)
        ? [value]
        : [];
    }
    case "UnaryExpression": {
      return value.operator === "-" &&
        value.argument.type === "Literal" &&
        typeof value.argument.value === "number" &&
        isRawLiteral(-value.argument.value, options)
        ? [value]
        : [];
    }
    case "ConditionalExpression": {
      return [
        ...collectRawLiterals(value.consequent, options),
        ...collectRawLiterals(value.alternate, options),
      ];
    }
    case "TSAsExpression":
    case "TSSatisfiesExpression":
    case "TSTypeAssertion":
    case "ParenthesizedExpression": {
      return collectRawLiterals(value.expression, options);
    }
    case "ArrayExpression": {
      return value.elements.flatMap((element) =>
        element === null ? [] : collectRawLiterals(element, options),
      );
    }
    case "ObjectExpression": {
      return value.properties.flatMap((nested) =>
        nested.type === "Property" &&
        nested.kind === "init" &&
        styleKeyName(nested, options.properties) === undefined
          ? collectRawLiterals(nested.value, options)
          : [],
      );
    }
    default: {
      return [];
    }
  }
}

function isRawLiteral(value: unknown, options: RawStyleValueOptions): boolean {
  return (typeof value === "string" || typeof value === "number") && !options.isAllowedValue(value);
}

function isInStyleContext(object: ESTree.ObjectExpression): boolean {
  let child: ESTree.Node = object;
  let ancestor: ESTree.Node | null = object.parent;

  while (ancestor !== null) {
    switch (ancestor.type) {
      case "JSXExpressionContainer": {
        return ancestor.parent.type === "JSXAttribute";
      }
      case "CallExpression": {
        if (ancestor.callee !== child && isStyleCallee(ancestor.callee)) {
          return true;
        }
        break;
      }
      case "TSAsExpression":
      case "TSSatisfiesExpression":
      case "TSTypeAssertion": {
        if (isStyleType(ancestor.typeAnnotation)) {
          return true;
        }
        break;
      }
      case "VariableDeclarator": {
        return ancestor.init === child && isStyleBinding(ancestor.id);
      }
      default: {
        break;
      }
    }

    child = ancestor;
    ancestor = ancestor.parent;
  }

  return false;
}

function isStyleCallee(callee: ESTree.Node): boolean {
  switch (callee.type) {
    case "Identifier": {
      return STYLE_CALLEE_NAMES.has(callee.name);
    }
    case "MemberExpression": {
      return callee.object.type === "Identifier" && callee.object.name === "styled";
    }
    case "CallExpression": {
      return callee.callee.type === "Identifier" && callee.callee.name === "styled";
    }
    default: {
      return false;
    }
  }
}

function isStyleBinding(id: ESTree.BindingPattern): boolean {
  if (id.type !== "Identifier") {
    return false;
  }

  const annotation = id.typeAnnotation?.typeAnnotation;
  return (
    STYLE_VARIABLE_NAME_PATTERN.test(id.name) ||
    (annotation !== undefined && isStyleType(annotation))
  );
}

function isStyleType(type: ESTree.TSType): boolean {
  if (type.type !== "TSTypeReference") {
    return false;
  }

  const { typeName } = type;
  const name =
    typeName.type === "Identifier"
      ? typeName.name
      : typeName.type === "TSQualifiedName"
        ? typeName.right.name
        : undefined;
  return name !== undefined && STYLE_TYPE_NAMES.has(name);
}
