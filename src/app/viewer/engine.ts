import {
  AcApDocManager,
  AcApFindLayoutHit,
  AcApI18n,
  AcApLayerInfo,
  AcApSettingManager,
  AcEdOpenMode,
  acapFindText,
  acapListFindLayouts,
  acapNavigateToFindHit,
} from '@mlightcad/cad-simple-viewer';
import {
  AcDbDatabaseConverterManager,
  AcDbFileType,
  acdbHostApplicationServices,
} from '@mlightcad/data-model';
import {AcDbLibreDwgConverter} from '@mlightcad/libredwg-converter';

import {exportPng} from './export-png';
import './font-init';
import './line-colors';
import {
  type Ratio,
  detectRatio,
  lengthFactor,
  scaleMeasurements,
  setMeasurementFormat,
} from './scale';

export type Layer = AcApLayerInfo;
export type Hit = AcApFindLayoutHit;
export interface Layout {
  id: string;
  name: string;
}

const DWG_WORKER = 'workers/libredwg-parser-worker.js';
const MTEXT_WORKER = 'workers/mtext-renderer-worker.js';
const DWG_WASM = 'workers/libredwg-web.wasm';

/** Fills the browser cache, so that the first drawing doesn't wait for these downloads. */
export async function preloadWorkers() {
  await Promise.all(
    [DWG_WORKER, DWG_WASM, MTEXT_WORKER].map(async url => {
      const response = await fetch(url, {priority: 'low'});
      // an unread body may never be downloaded in full
      await response.arrayBuffer();
    }),
  );
}

/**
 * Wraps the CAD engine, which is a page-wide singleton. This module is large, so it must only be
 * loaded with a dynamic import.
 */
export class Engine {
  private manager: AcApDocManager;
  private unwatchLayers?: () => void;

  constructor(
    host: HTMLElement,
    private onLayers: (layers: Layer[]) => void,
  ) {
    AcApI18n.setCurrentLocale('zh');
    AcApSettingManager.instance.apply(
      {isShowCommandLine: false, isShowViewCubeCompass: false},
      {persist: false},
    );
    // LibreDWG is GPL: keep it in its own worker file, never in our bundle
    AcDbDatabaseConverterManager.instance.register(
      AcDbFileType.DWG,
      new AcDbLibreDwgConverter({
        convertByEntityType: false,
        useWorker: true,
        parserWorkerUrl: DWG_WORKER,
      }),
    );
    this.manager = AcApDocManager.createInstance({
      container: host,
      autoResize: true,
      simpleUi: false,
      notificationCenter: false,
      builtinOpenFileDialog: false,
      webworkerFileUrls: {dwgParser: DWG_WORKER, mtextRender: MTEXT_WORKER},
    })!;
  }

  /** Resolves to false when the file can't be read or holds nothing to draw. */
  async open(name: string, content: ArrayBuffer): Promise<boolean> {
    // the library leaves the labels of the previous drawing on screen
    this.manager.curView.htmlTransientManager.clear();
    // text in a font we don't have is lost if it is drawn before the fallback fonts are there
    await this.manager.awaitPresetFontsReady();
    // review mode is the least that allows measuring
    const opened = await this.manager.openDocument(name, content, {mode: AcEdOpenMode.Review});
    // a damaged DWG "opens" as an empty drawing, so an empty one counts as a failure
    if (!opened || this.isEmpty()) {
      return false;
    }
    scaleMeasurements(this.database);
    this.unwatchLayers?.();
    const store = this.manager.curDocument.layerStore;
    const publish = () => this.onLayers(store.getLayers());
    store.events.changed.addEventListener(publish);
    this.unwatchLayers = () => store.events.changed.removeEventListener(publish);
    publish();
    return true;
  }

  private get database() {
    return this.manager.curDocument.database;
  }

  private isEmpty() {
    const blocks = this.database.tables.blockTable;
    return [blocks.modelSpace.objectId, ...this.layouts().map(layout => layout.id)].every(id => {
      const block = blocks.getIdAt(id);
      return !block || [...block.newIterator()].length === 0;
    });
  }

  layouts(): Layout[] {
    return acapListFindLayouts(this.database).map(({btrId, name}) => ({id: btrId, name}));
  }

  activeLayout() {
    return this.manager.curView.activeLayoutBtrId;
  }

  setLayout(id: string) {
    acdbHostApplicationServices().layoutManager.setCurrentLayoutBtrId(id, this.database);
  }

  /** Of the active layout; undefined when it can't be told. */
  detectRatio() {
    return detectRatio(this.database, this.activeLayout());
  }

  /**
   * Applies to the active layout, so call it again after a layout change. Without `metric`, lengths
   * use the units of the drawing's header.
   */
  setMeasurementFormat(ratio: Ratio, metric: boolean) {
    const db = this.database;
    const factor = lengthFactor(db, this.activeLayout(), ratio);
    setMeasurementFormat(factor, metric, this.manager.curView, db);
  }

  setLayerVisible(layer: Layer, visible: boolean) {
    const store = this.manager.curDocument.layerStore;
    if (visible && layer.isFrozen) {
      store.setLayerFrozen(layer.name, false);
    }
    store.setLayerOn(layer.name, visible);
  }

  isolateLayer(name: string) {
    this.manager.curDocument.layerStore.isolateSingleLayer(name);
  }

  showAllLayers() {
    this.manager.curDocument.layerStore.setAllLayersOn();
  }

  find(query: string) {
    return acapFindText(this.database, query, {currentLayoutId: this.activeLayout()});
  }

  async goTo(hit: Hit) {
    await acapNavigateToFindHit(this.manager, hit);
  }

  /** Not `zoomToSmartExtents`: it crops ordinary drawings and loses the page in paper layouts. */
  fit() {
    this.manager.curView.zoomToFitDrawing();
  }

  run(command: 'measuredistance' | 'measurearea' | 'clearmeasurements' | 'switchbg') {
    this.manager.sendStringToExecute(command);
  }

  async savePng() {
    await exportPng(this.manager.curView, 4096);
  }
}
