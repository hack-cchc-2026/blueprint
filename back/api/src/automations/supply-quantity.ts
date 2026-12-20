import { normalized } from '../common/normalized';
import { sameUnit, unitLabel } from './supply-policy';

// The spoken unit and the planning unit are independent. Aliases never encode
// conversion factors (even two boxes of the same product may differ in size).
const units: [RegExp, string, string, boolean][] = [
  [/^(?:unidad(?:es)?|un|und|unid|uds?|wc|wcs)$/, 'unidad', 'unidades', true],
  [/^(?:cajas?|cjas?)$/, 'caja', 'cajas', true],
  [/^sacos?$/, 'saco', 'sacos', true],
  [/^paquetes?$/, 'paquete', 'paquetes', true],
  [/^pallets?$/, 'pallet', 'pallets', true],
  [/^bolsas?$/, 'bolsa', 'bolsas', true],
  [/^rollos?$/, 'rollo', 'rollos', true],
  [/^piezas?$/, 'pieza', 'piezas', true],
  [/^par(?:es)?$/, 'par', 'pares', true],
  [/^(?:kilos?|kilogramos?|kgs?)$/, 'kg', 'kg', false],
  [/^(?:m[2²]|metros? cuadrados?)$/, 'm²', 'm²', false],
  [/^(?:m[3³]|metros? cubicos?)$/, 'm³', 'm³', false],
  [/^(?:m|metros?)$/, 'm', 'm', false],
  [/^(?:l|lts?|litros?)$/, 'litro', 'litros', false],
  [/^(?:t|ton|toneladas?)$/, 'tonelada', 'toneladas', false],
];
const lookup = (unit: string) => units.find(([pattern]) => pattern.test(normalized(unit)));

export function readQuantity(raw: string, planUnit: string) {
  const text = normalized(raw)
    .replace(/\s+/g, ' ')
    .replace(/[.!]+$/, '')
    .trim()
    .replace(/ (?:disponibles?|utilizables?|en bodega|net[ao]s?)$/, '');
  const match = text.match(
    /^(?:si,? )?(?:confirmo (?:que )?)?(?:hay|son|queda[n]?|faltan?|necesito|necesitamos|tenemos|tengo|conte|hay disponibles|stock fisico de|faltante neto de)?\s*(\d{1,6}(?:[.,]\d+)?)\s*([a-z]+[²³23]?(?: (?:cuadrados?|cubicos?))?)?$/,
  );
  if (!match || (!match[2] && !sameUnit(planUnit, 'unidad'))) return;
  const value = Number(match[1].replace(',', '.'));
  const reported = match[2] || 'unidad';
  const spec = lookup(reported);
  const comparable = spec ? spec === lookup(planUnit) : sameUnit(reported, planUnit);
  if ((!spec && !comparable) || (spec?.[3] && !Number.isInteger(value))) return;
  const unit = spec?.[1] ?? planUnit;
  const label = String(value).replace('.', ',') + ' ' + (spec ? spec[value === 1 ? 1 : 2] : unitLabel(value, planUnit));
  return { value, unit, label, comparable };
}

export function describeQuantity(raw: string, planUnit: string) {
  const quantity = readQuantity(raw, planUnit);
  if (!quantity) return 'sin confirmar';
  return quantity.label + (quantity.comparable ? '' : ' (equivalencia en ' + unitLabel(2, planUnit) + ' pendiente)');
}
