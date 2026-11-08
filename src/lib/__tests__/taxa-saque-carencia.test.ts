import { describe, it, expect } from "vitest";
import { calcularSaqueCarencia } from "@/lib/taxa-saque-carencia";

describe("calcularSaqueCarencia", () => {
  it("o valor digitado sai do capital e os 15% saem dele (R$ 500 -> taxa 75, Pix 425)", () => {
    expect(calcularSaqueCarencia(500)).toEqual({ valorBruto: 500, taxa: 75, valorLiquido: 425 });
  });

  it("R$ 4.000 -> taxa 600, Pix 3.400", () => {
    expect(calcularSaqueCarencia(4000)).toEqual({ valorBruto: 4000, taxa: 600, valorLiquido: 3400 });
  });

  it("arredonda pro centavo e bruto = taxa + Pix sempre", () => {
    const r = calcularSaqueCarencia(100.07); // 15% = 15,0105 -> 15,01
    expect(r.taxa).toBe(15.01);
    expect(r.valorLiquido).toBe(85.06);
    for (const v of [0.01, 0.07, 99.99, 1234.56, 4705.88]) {
      const c = calcularSaqueCarencia(v);
      expect(Math.round((c.taxa + c.valorLiquido) * 100)).toBe(Math.round(c.valorBruto * 100));
    }
  });
});
