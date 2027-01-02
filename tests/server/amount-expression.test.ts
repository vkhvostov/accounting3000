import { describe, expect, it } from "vitest";

import {
  evaluateAmountExpression,
  filterAmountExpressionInput,
  hasAmountOperator,
} from "@/lib/amount-expression";

describe("amount expression calculator", () => {
  it("evaluates arithmetic expressions with operator precedence and comma decimals", () => {
    expect(evaluateAmountExpression("12.50+4.20", 2)).toBe("16.70");
    expect(evaluateAmountExpression("12,50 + 4,20", 2)).toBe("16.70");
    expect(evaluateAmountExpression("10+2*3.5", 2)).toBe("17.00");
    expect(evaluateAmountExpression("50 - 12.35", 2)).toBe("37.65");
    expect(evaluateAmountExpression("45 / 2", 2)).toBe("22.50");
    expect(evaluateAmountExpression("100/3", 2)).toBe("33.33");
  });

  it("detects operators and filters disallowed characters", () => {
    expect(hasAmountOperator("12.50")).toBe(false);
    expect(hasAmountOperator("12.50+3")).toBe(true);
    expect(filterAmountExpressionInput("12.50 + abc 4×2")).toBe("12.50 +  4*2");
  });

  it("rejects malformed expressions and division by zero", () => {
    expect(evaluateAmountExpression("10/0", 2)).toBeNull();
    expect(evaluateAmountExpression("12+", 2)).toBeNull();
    expect(evaluateAmountExpression("", 2)).toBeNull();
    expect(evaluateAmountExpression("12.3.4", 2)).toBeNull();
  });
});
