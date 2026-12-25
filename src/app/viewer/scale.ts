import {
  AcApMeasureAreaCmd,
  AcApMeasureAreaEntity,
  type AcTrView2d,
  MEASUREMENT_LAYER,
  getMeasurementSnapshot,
  getMeasurementValueText,
} from '@mlightcad/cad-simple-viewer';
import {
  AcDbAlignedDimension,
  type AcDbDatabase,
  AcDbDiametricDimension,
  AcDbFormatter,
  AcDbLinearUnits,
  AcDbPlotPaperUnits,
  AcDbRadialDimension,
  AcDbUnitsValue,
  AcDbViewport,
  acdbIsDefaultPaperSpaceViewport,
} from '@mlightcad/data-model';

/** Real length per drawn length: 100 means the drawing is 1:100. */
export type Ratio = number;

// INSUNITS code -> size in paper units, for metric (mm) and imperial (inch) paper
const METRIC: Record<number, number> = {4: 1, 5: 10, 6: 1000, 7: 1_000_000, 14: 100};
const IMPERIAL: Record<number, number> = {1: 1, 2: 12, 10: 36};

/** Undefined when the drawing doesn't say, or its viewports disagree. */
export function detectRatio(db: AcDbDatabase, layoutId: string): Ratio | undefined {
  const model = db.tables.blockTable.modelSpace.objectId;
  if (layoutId === model) {
    return dimensionRatio(db, model);
  }
  const ratios = entities(db, layoutId)
    .filter(entity => entity instanceof AcDbViewport)
    .filter(
      view => !acdbIsDefaultPaperSpaceViewport(view) && view.height > 0 && view.viewHeight > 0,
    )
    .map(view => view.viewHeight / view.height);
  if (!ratios.length) {
    return dimensionRatio(db, layoutId);
  }
  if (Math.max(...ratios) > Math.min(...ratios) * 1.005) {
    return undefined;
  }
  return tidy(ratios[0] * (dimensionRatio(db, model) ?? 1) * modelUnitInPaperUnits(db, layoutId));
}

/** What to multiply lengths in a layout by; the result is in the drawing's own units. */
export function lengthFactor(db: AcDbDatabase, layoutId: string, ratio: Ratio) {
  return layoutId === db.tables.blockTable.modelSpace.objectId
    ? ratio
    : ratio / modelUnitInPaperUnits(db, layoutId);
}

/** The scale that most dimensions apply to their measured length (DIMLFAC). */
function dimensionRatio(db: AcDbDatabase, layoutId: string): Ratio | undefined {
  const inModel = layoutId === db.tables.blockTable.modelSpace.objectId;
  const counts = new Map<Ratio, number>();
  let total = 0;
  for (const entity of entities(db, layoutId)) {
    if (
      entity instanceof AcDbAlignedDimension ||
      entity instanceof AcDbRadialDimension ||
      entity instanceof AcDbDiametricDimension
    ) {
      const factor = entity.dimensionStyle.dimlfac;
      // a negative factor only applies in paper space
      const ratio = tidy(factor < 0 && inModel ? 1 : Math.abs(factor) || 1);
      counts.set(ratio, (counts.get(ratio) ?? 0) + 1);
      total++;
    }
  }
  // details are often drawn at another scale, so allow a minority to differ
  return [...counts].find(([, count]) => count >= total * 0.8)?.[0];
}

function entities(db: AcDbDatabase, layoutId: string) {
  return [...(db.tables.blockTable.getIdAt(layoutId)?.newIterator() ?? [])];
}

/** Falls back to 1 when the units don't match the paper: INSUNITS is then usually just wrong. */
function modelUnitInPaperUnits(db: AcDbDatabase, layoutId: string) {
  const layout = [...db.objects.layout.newIterator()].find(
    item => item.blockTableRecordId === layoutId,
  );
  const sizes = layout?.plotPaperUnits === AcDbPlotPaperUnits.kInches ? IMPERIAL : METRIC;
  return sizes[db.insunits] ?? 1;
}

/** Drops the noise of viewport sizes: 99.9998 -> 100, 0.50001 -> 0.5. */
function tidy(ratio: number): Ratio {
  const whole = ratio >= 1 ? Math.round(ratio) : 1 / Math.round(1 / ratio);
  return Math.abs(ratio / whole - 1) < 0.001 ? whole : Number(ratio.toPrecision(5));
}

// The library stops reading a DXF dimension at its last subclass marker, which loses the overrides
// (such as DIMLFAC) stored after it.
const readDimension = AcDbAlignedDimension.prototype.dxfInFields;
AcDbAlignedDimension.prototype.dxfInFields = function (filer) {
  readDimension.call(this, filer);
  while (!filer.atEndOfObject && !filer.atEof && !filer.atExtendedData) {
    filer.readItem();
  }
  return this;
};

let factor = 1;
let forceMetric = true;
const areaDatabases = new WeakMap<AcDbDatabase, AcDbDatabase>();

/**
 * Makes measurement labels of this drawing follow `setMeasurementFormat`. The library formats areas with
 * its length formatter, so area code gets a stand-in database that applies the factor twice.
 */
export function scaleMeasurements(db: AcDbDatabase) {
  if (areaDatabases.has(db)) {
    return;
  }
  const formatter = db.formatter;
  const format = formatter.formatLength.bind(formatter);
  const metric = new AcDbFormatter(metricDatabase(db));
  // only measurements ask for units; the others are coordinates and typed input
  formatter.formatLength = (value, options) => {
    const length = options?.showUnits ? value * factor : value;
    const write = (value: number) =>
      forceMetric ? metric.formatLength(value, options) : format(value, options);
    // without decimals, the library also strips the zeros of the number itself: 100.3 -> 1
    const rounded = Math.round(length);
    if (db.luprec >= 0.5 || !usesDecimals(db) || Math.abs(length - rounded) < 1e-9) {
      return write(length);
    }
    return (options?.showApproximate ? '~ ' : '') + write(rounded);
  };
  const areaFormatter: typeof formatter = Object.create(formatter);
  areaFormatter.formatLength = (value, options) => formatter.formatLength(value * factor, options);
  const areaDb: AcDbDatabase = Object.create(db, {formatter: {value: areaFormatter}});
  areaDatabases.set(db, areaDb);
  // the library passes the stand-in on when an area is edited
  areaDatabases.set(areaDb, areaDb);
}

/**
 * Our drawings are metric, but many carry the inch header of an imperial template. Lengths are then
 * shown as decimal millimetres, unconverted, instead of with foot and inch marks.
 */
function metricDatabase(db: AcDbDatabase): AcDbDatabase {
  return Object.create(db, {
    insunits: {
      get: () => (db.insunits in METRIC ? db.insunits : AcDbUnitsValue.Millimeters),
    },
    lunits: {
      get: () => (db.lunits === AcDbLinearUnits.Scientific ? db.lunits : AcDbLinearUnits.Decimal),
    },
  });
}

const usesDecimals = ({lunits}: AcDbDatabase) =>
  lunits !== AcDbLinearUnits.Scientific &&
  (forceMetric ||
    (lunits !== AcDbLinearUnits.Architectural && lunits !== AcDbLinearUnits.Fractional));

const areaDatabase = (db: AcDbDatabase) => areaDatabases.get(db) ?? db;

const drawArea = AcApMeasureAreaEntity.prototype['subWorldDrawWithDb'];
AcApMeasureAreaEntity.prototype['subWorldDrawWithDb'] = function (view, db) {
  return drawArea.call(this, view, areaDatabase(db));
};

const measureArea = AcApMeasureAreaCmd.prototype.execute;
AcApMeasureAreaCmd.prototype.execute = function (context) {
  const doc = Object.create(context.doc, {database: {value: areaDatabase(context.doc.database)}});
  return measureArea.call(this, Object.create(context, {doc: {value: doc}}));
};

/** Also updates the measurements already on the active layout. */
export function setMeasurementFormat(
  lengthFactor: number,
  metric: boolean,
  view: AcTrView2d,
  db: AcDbDatabase,
) {
  factor = lengthFactor;
  forceMetric = metric;
  for (const group of view.htmlTransientManager.groupsOnLayer(MEASUREMENT_LAYER)) {
    if (group.layoutId && group.layoutId !== view.activeLayoutBtrId) {
      continue;
    }
    const isArea = getMeasurementSnapshot(group.id)?.type === 'area';
    const text = getMeasurementValueText(group.id, isArea ? areaDatabase(db) : db);
    for (const child of group.children) {
      (child as {setText?: (text: string) => void}).setText?.(text);
    }
  }
  view.isHtmlDirty = true;
}
