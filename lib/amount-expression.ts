/**
 * Safe recursive-descent evaluator for simple arithmetic expressions typed into amount inputs
 * (e.g. `12.50+4.20`, `50-12,30`, `3*4.50`, `45/2`). Never uses `eval` or `Function`.
 */
type Token = { kind: "num"; value: number } | { kind: "op"; value: "+" | "-" | "*" | "/" };

const MAX_EXPRESSION_LENGTH = 80;

/** Returns whether an input string contains an arithmetic operator after the start. */
export function hasAmountOperator(input: string): boolean {
  return /\d\s*[+\-*/−×÷]/.test(input.trim());
}

/** Filters characters allowed in an amount expression (digits, separators, basic operators, spaces). */
export function filterAmountExpressionInput(input: string, allowLeadingMinus = false): string {
  const normalized = input.replaceAll("−", "-").replaceAll("×", "*").replaceAll("÷", "/");
  let output = "";
  for (const ch of normalized) {
    if (
      (ch >= "0" && ch <= "9") ||
      ch === "." ||
      ch === "," ||
      ch === "+" ||
      ch === "*" ||
      ch === "/" ||
      ch === " " ||
      (ch === "-" && (allowLeadingMinus || output.length > 0))
    ) {
      output += ch;
    }
  }
  return output.slice(0, MAX_EXPRESSION_LENGTH);
}

function tokenize(input: string): Token[] | null {
  const cleaned = input
    .trim()
    .replaceAll("−", "-")
    .replaceAll("×", "*")
    .replaceAll("÷", "/")
    .replaceAll(",", ".");
  if (!cleaned || cleaned.length > MAX_EXPRESSION_LENGTH) return null;

  const tokens: Token[] = [];
  let index = 0;

  while (index < cleaned.length) {
    const ch = cleaned[index]!;
    if (ch === " ") {
      index++;
      continue;
    }
    if (ch === "+" || ch === "-" || ch === "*" || ch === "/") {
      tokens.push({ kind: "op", value: ch });
      index++;
      continue;
    }
    if ((ch >= "0" && ch <= "9") || ch === ".") {
      const start = index;
      let dots = 0;
      while (index < cleaned.length) {
        const cur = cleaned[index]!;
        if (cur >= "0" && cur <= "9") {
          index++;
        } else if (cur === ".") {
          dots++;
          if (dots > 1) return null;
          index++;
        } else {
          break;
        }
      }
      const raw = cleaned.slice(start, index);
      if (raw === ".") return null;
      const value = Number(raw);
      if (!Number.isFinite(value)) return null;
      tokens.push({ kind: "num", value });
      continue;
    }
    return null;
  }

  return tokens.length > 0 ? tokens : null;
}

/**
 * Evaluates a basic arithmetic expression (`+`, `-`, `*`, `/` with standard precedence)
 * and formats it to `minorUnit` decimal places using `.` as decimal separator.
 * Returns `null` when the expression is invalid, incomplete, or divides by zero.
 */
export function evaluateAmountExpression(input: string, minorUnit = 2): string | null {
  const tokens = tokenize(input);
  if (!tokens) return null;

  let cursor = 0;

  function parseFactor(): number | null {
    const token = tokens![cursor];
    if (!token) return null;
    if (token.kind === "op" && (token.value === "+" || token.value === "-")) {
      cursor++;
      const operand = parseFactor();
      if (operand === null) return null;
      return token.value === "-" ? -operand : operand;
    }
    if (token.kind === "num") {
      cursor++;
      return token.value;
    }
    return null;
  }

  function parseTerm(): number | null {
    let left = parseFactor();
    if (left === null) return null;
    while (cursor < tokens!.length) {
      const token = tokens![cursor];
      if (token?.kind === "op" && (token.value === "*" || token.value === "/")) {
        cursor++;
        const right = parseFactor();
        if (right === null) return null;
        if (token.value === "/") {
          if (right === 0) return null;
          left /= right;
        } else {
          left *= right;
        }
      } else {
        break;
      }
    }
    return left;
  }

  function parseExpression(): number | null {
    let left = parseTerm();
    if (left === null) return null;
    while (cursor < tokens!.length) {
      const token = tokens![cursor];
      if (token?.kind === "op" && (token.value === "+" || token.value === "-")) {
        cursor++;
        const right = parseTerm();
        if (right === null) return null;
        left = token.value === "+" ? left + right : left - right;
      } else {
        break;
      }
    }
    return left;
  }

  const result = parseExpression();
  if (result === null || cursor !== tokens.length || !Number.isFinite(result)) return null;

  const factor = 10 ** minorUnit;
  const rounded = Math.round(result * factor) / factor;
  if (!Number.isFinite(rounded)) return null;
  // Strip floating-point -0
  const normalized = Object.is(rounded, -0) ? 0 : rounded;
  return minorUnit === 0 ? String(Math.round(normalized)) : normalized.toFixed(minorUnit);
}
