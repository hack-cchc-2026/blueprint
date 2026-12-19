import { normalized } from '../common/normalized';

// A project card or planning table can show inputs, but cannot derive an answer.
export function needsAnalysis(message: string): boolean {
  const text = normalized(message);
  const delay = /\b(?:atraso|demora|retraso|dias? adicionales?)\b/.test(text);
  return /\b(?:analiza|analizar|analisis|calcula|calcular|calculo|multiplica|multiplicar|divide|dividir|suma|sumar|resta|restar|promedio|porcentaje|diferencia entre|como se relacionan?|impacto economico)\b/.test(text)
    || /\b(?:costaria|costarian|representaria|significaria|supondria|pasaria si|ocurriria si)\b/.test(text)
    || (delay && /\b(?:impacto|compara|explica|estima|cuanto cuesta|cuanto sale)\b/.test(text));
}
