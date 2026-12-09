// Extracted runtime from main.js
// Preserves legacy board instance semantics by invoking methods with board as this.

// Maximum number of pages; keep in sync with PROJECT_IMPORT_MAX_PAGES in project-manager.js.
const MAX_PAGES = 300;
const PAGE_BITMAP_MEMORY_BUDGET_BYTES = 256 * 1024 * 1024;

// Background image payloads are shared by every page that inherits them, but a
// per-page map serializes one full copy per entry — a 2 MB photo on 30 pages
// wrote ~60 MB on every page switch and blew the localStorage quota, silently
// disabling pageBackgrounds persistence. Large payloads are therefore stored
// once in a fingerprint-keyed pool (board.sharedPageBackgroundImages) and page
// entries keep a compact "shared:<fingerprint>" reference. Small payloads stay
// inline so legacy data and trivial cases keep their exact previous shape.
const SHARED_IMAGE_PREFIX = 'shared:';
const SHARED_IMAGE_INLINE_MIN_LENGTH = 2048;

function getSharedImageSignature(value) {
    let hash = 2166136261;
    for (let index = 0; index < value.length; index++) {
        hash = Math.imul(hash ^ value.charCodeAt(index), 16777619);
    }
    return `${value.length}:${(hash >>> 0).toString(16)}`;
}

function resolveSharedBackgroundImage(board, value) {
    if (typeof value !== 'string' || !value.startsWith(SHARED_IMAGE_PREFIX)) {
        return value;
    }
    const pool = board?.sharedPageBackgroundImages;
    const resolved = pool instanceof Map ? pool.get(value.slice(SHARED_IMAGE_PREFIX.length)) : null;
    if (typeof resolved !== 'string') {
        console.warn('Shared background image is missing from the pool; clearing the reference.');
        return null;
    }
    return resolved;
}

function shareBackgroundImagePayload(board, value) {
    if (typeof value !== 'string'
        || value.length <= SHARED_IMAGE_INLINE_MIN_LENGTH
        || value.startsWith(SHARED_IMAGE_PREFIX)) {
        return value;
    }
    const pool = board.sharedPageBackgroundImages instanceof Map
        ? board.sharedPageBackgroundImages
        : (board.sharedPageBackgroundImages = new Map());
    // Reuse identical images, including entries saved with the old edge-based keys.
    for (const [key, payload] of pool) {
        if (payload === value) return SHARED_IMAGE_PREFIX + key;
    }
    const base = getSharedImageSignature(value);
    let signature = base;
    for (let suffix = 1; pool.has(signature); suffix++) {
        signature = `${base}:${suffix}`;
    }
    pool.set(signature, value);
    return SHARED_IMAGE_PREFIX + signature;
}

function pruneSharedBackgroundImagePool(board) {
    const pool = board?.sharedPageBackgroundImages;
    if (!(pool instanceof Map)) {
        return;
    }
    const referenced = new Set();
    Object.values(board.pageBackgrounds || {}).forEach((background) => {
        const value = background?.backgroundImageData;
        if (typeof value === 'string' && value.startsWith(SHARED_IMAGE_PREFIX)) {
            referenced.add(value.slice(SHARED_IMAGE_PREFIX.length));
        }
    });
    Array.from(pool.keys()).forEach((signature) => {
        if (!referenced.has(signature)) {
            pool.delete(signature);
        }
    });
}

function normalizePageNumber(pageNumber, fallback = 1) {
        const normalizedPage = parseInt(pageNumber, 10);
        if (!Number.isInteger(normalizedPage) || normalizedPage <= 0) {
            return fallback;
        }
        if (normalizedPage > MAX_PAGES) {
            console.warn(`Page number ${normalizedPage} exceeds the maximum of ${MAX_PAGES} pages; clamping.`);
            return MAX_PAGES;
        }
        return normalizedPage;
}

function cloneSerializable(value) {
        return (window.safeDeepClone || ((v) => JSON.parse(JSON.stringify(v))))(value);
}

function getDefaultCoordinateOverlayState(backgroundManager) {
        if (typeof backgroundManager?.getDefaultCoordinateOverlayState === 'function') {
            return backgroundManager.getDefaultCoordinateOverlayState();
        }

        return {
            showTicks: true,
            showLabels: true,
            showPointLabels: true,
            showOrigin: true,
            pointLineMode: 'auto',
            connectPoints: true,
            snapToGrid: true,
            lineColor: '#2563eb',
            points: [],
            plots: [],
            groups: []
        };
}

function getDefaultImageTransform() {
        return {
            x: 0,
            y: 0,
            width: 0,
            height: 0,
            rotation: 0,
            scale: 1,
            flipHorizontal: false,
            flipVertical: false
        };
}

function normalizeImageTransform(transform) {
        const nextTransform = transform && typeof transform === 'object' ? transform : {};
        const defaults = getDefaultImageTransform();
        const scale = Number.isFinite(nextTransform.scale) ? nextTransform.scale : defaults.scale;
        let x = Number.isFinite(nextTransform.x) ? nextTransform.x : defaults.x;
        let y = Number.isFinite(nextTransform.y) ? nextTransform.y : defaults.y;
        let width = Number.isFinite(nextTransform.width) ? nextTransform.width : defaults.width;
        let height = Number.isFinite(nextTransform.height) ? nextTransform.height : defaults.height;

        if (scale && scale !== 1 && width > 0 && height > 0) {
            const factor = Math.abs(scale);
            const newWidth = width * factor;
            const newHeight = height * factor;
            x -= (newWidth - width) / 2;
            y -= (newHeight - height) / 2;
            width = newWidth;
            height = newHeight;
        }

        return {
            x,
            y,
            width,
            height,
            rotation: Number.isFinite(nextTransform.rotation) ? nextTransform.rotation : defaults.rotation,
            scale: 1,
            flipHorizontal: !!nextTransform.flipHorizontal,
            flipVertical: !!nextTransform.flipVertical
        };
}

function normalizeBackgroundState(backgroundManager, backgroundState) {
        const nextBackground = backgroundState && typeof backgroundState === 'object' ? backgroundState : {};
        const hasCoordinateOverlayState = Object.prototype.hasOwnProperty.call(nextBackground, 'coordinateOverlayState');
        return {
            backgroundColor: typeof nextBackground.backgroundColor === 'string' ? nextBackground.backgroundColor : '#ffffff',
            backgroundPattern: typeof nextBackground.backgroundPattern === 'string' ? nextBackground.backgroundPattern : 'blank',
            bgOpacity: Number.isFinite(nextBackground.bgOpacity) ? nextBackground.bgOpacity : 1,
            patternIntensity: Number.isFinite(nextBackground.patternIntensity) ? nextBackground.patternIntensity : 0.5,
            patternDensity: Number.isFinite(nextBackground.patternDensity) ? nextBackground.patternDensity : 1,
            coordinateOriginX: Number.isFinite(nextBackground.coordinateOriginX) ? nextBackground.coordinateOriginX : 0,
            coordinateOriginY: Number.isFinite(nextBackground.coordinateOriginY) ? nextBackground.coordinateOriginY : 0,
            coordinateOverlayState: hasCoordinateOverlayState
                ? nextBackground.coordinateOverlayState
                : getDefaultCoordinateOverlayState(backgroundManager),
            backgroundImageData: typeof nextBackground.backgroundImageData === 'string' && nextBackground.backgroundImageData
                ? nextBackground.backgroundImageData
                : null,
            imageSize: Number.isFinite(nextBackground.imageSize) && nextBackground.imageSize > 0 ? nextBackground.imageSize : 1,
            imageTransform: normalizeImageTransform(nextBackground.imageTransform),
            gifLoopCount: Number.isFinite(nextBackground.gifLoopCount) && nextBackground.gifLoopCount >= 0
                ? nextBackground.gifLoopCount
                : 0,
            backgroundOutsideLayerOrder: Number.isFinite(nextBackground.backgroundOutsideLayerOrder)
                && nextBackground.backgroundOutsideLayerOrder >= 1
                ? nextBackground.backgroundOutsideLayerOrder
                : 1
        };
}

function getPageSnapshotByteLength(snapshot) {
        if (!snapshot) return 0;
        if (Number.isFinite(snapshot.data?.byteLength)) {
            return snapshot.data.byteLength;
        }
        if (Number.isFinite(snapshot.width) && Number.isFinite(snapshot.height)) {
            return Math.max(0, snapshot.width * snapshot.height * 4);
        }
        return 0;
}

function touchPageSnapshot(pageNumber) {
        if (!(this.pageSnapshotAccessOrder instanceof Map)) {
            this.pageSnapshotAccessOrder = new Map();
        }
        this.pageSnapshotAccessCounter = (this.pageSnapshotAccessCounter || 0) + 1;
        this.pageSnapshotAccessOrder.set(pageNumber, this.pageSnapshotAccessCounter);
}

function isPageSceneRasterRegenerable(pageNumber) {
        const scene = this.pageScenes?.[String(pageNumber)];
        const hasRasterFallbackTracking = this.pageRasterFallbackPages instanceof Set;
        const requiresRasterBase = hasRasterFallbackTracking
            && this.pageRasterFallbackPages.has(pageNumber);
        const hasRasterBase = requiresRasterBase
            && this.pageRasterFallbackBases instanceof Map
            && Boolean(this.pageRasterFallbackBases.get(pageNumber));
        if (requiresRasterBase && !hasRasterBase) {
            return false;
        }
        if (requiresRasterBase && !scene) {
            return true;
        }
        if (!scene) {
            // With explicit fallback tracking, no scene and no raster base
            // means a genuinely blank page. Clearing the canvas regenerates it.
            // Stay conservative if an older/incomplete board lacks tracking.
            return hasRasterFallbackTracking;
        }
        if (typeof scene !== 'object' || typeof this.drawingEngine?.renderScene !== 'function') {
            return false;
        }

        const hasRenderableContent = Boolean(
            scene.textObjects?.length
            || scene.strokes?.length
            || scene.stampedImages?.length
        );
        if (!hasRenderableContent) {
            return hasRasterFallbackTracking;
        }

        if (Array.isArray(scene.textObjects) && scene.textObjects.length > 0
            && typeof this.insertTextManager?.setTextObjects !== 'function') {
            return false;
        }

        if (Array.isArray(scene.strokes)) {
            const hasUnrenderableShape = scene.strokes.some((stroke) =>
                (stroke?.shapeType && stroke.renderMode !== 'shape')
                || (stroke?.renderMode === 'shape'
                    && typeof this.shapeDrawingManager?.drawStoredShapeOnContext !== 'function')
            );
            if (hasUnrenderableShape) {
                return false;
            }
        }

        if (Array.isArray(scene.stampedImages) && scene.stampedImages.some((image) =>
            !image?.imageElement || image.imageElement.complete === false
        )) {
            return false;
        }

        return true;
}

function getPageRasterFallbackBase(pageNumber) {
        const normalizedPage = normalizePageNumber(pageNumber, this.currentPage || 1);
        if (!(this.pageRasterFallbackPages instanceof Set)
            || !this.pageRasterFallbackPages.has(normalizedPage)
            || !(this.pageRasterFallbackBases instanceof Map)) {
            return null;
        }
        const base = this.pageRasterFallbackBases.get(normalizedPage);
        if (!base) {
            this.pageRasterFallbackScaledBases?.delete?.(normalizedPage);
            return null;
        }
        if (isPageSnapshotCompatible.call(this, base)) {
            this.pageRasterFallbackScaledBases?.delete?.(normalizedPage);
            return base;
        }
        const shouldCacheScaledBase = normalizedPage === this.currentPage;
        if (shouldCacheScaledBase) {
            if (!(this.pageRasterFallbackScaledBases instanceof Map)) {
                this.pageRasterFallbackScaledBases = new Map();
            }
            Array.from(this.pageRasterFallbackScaledBases.keys()).forEach((cachedPageNumber) => {
                if (cachedPageNumber !== normalizedPage) {
                    this.pageRasterFallbackScaledBases.delete(cachedPageNumber);
                }
            });
            const cachedBase = this.pageRasterFallbackScaledBases.get(normalizedPage);
            if (isPageSnapshotCompatible.call(this, cachedBase)) {
                return cachedBase;
            }
        }
        const scaledBase = scalePageSnapshotToCanvas.call(this, base);
        if (scaledBase && shouldCacheScaledBase) {
            // Preserve the original pixels. Dynamic render scaling can change
            // the backing size repeatedly; resampling an already-resampled
            // base would progressively degrade it. Cache only the visible page
            // so background session encoding cannot double memory for all pages.
            this.pageRasterFallbackScaledBases.set(normalizedPage, scaledBase);
        }
        return scaledBase;
}

function enforcePageBitmapMemoryBudget() {
        if (!Array.isArray(this.pages) || this.pages.length === 0) {
            return 0;
        }

        let totalBytes = this.pages.reduce(
            (total, snapshot) => total + getPageSnapshotByteLength(snapshot),
            0
        );
        if (totalBytes <= PAGE_BITMAP_MEMORY_BUDGET_BYTES) {
            return totalBytes;
        }

        const accessOrder = this.pageSnapshotAccessOrder instanceof Map
            ? this.pageSnapshotAccessOrder
            : new Map();
        const candidates = this.pages
            .map((snapshot, index) => ({
                snapshot,
                index,
                pageNumber: index + 1,
                lastAccess: accessOrder.get(index + 1) || 0
            }))
            .filter((entry) => entry.snapshot
                && entry.pageNumber !== this.currentPage
                && isPageSceneRasterRegenerable.call(this, entry.pageNumber))
            .sort((left, right) => left.lastAccess - right.lastAccess);

        for (const candidate of candidates) {
            if (totalBytes <= PAGE_BITMAP_MEMORY_BUDGET_BYTES) break;
            totalBytes -= getPageSnapshotByteLength(candidate.snapshot);
            this.pages[candidate.index] = null;
        }

        return totalBytes;
}

function clearCanvasPixels() {
        this.ctx.save?.();
        try {
            this.ctx.setTransform?.(1, 0, 0, 1, 0, 0);
            this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
        } finally {
            this.ctx.restore?.();
        }
}

function isPageSnapshotCompatible(imageData) {
        return Boolean(
            imageData &&
            Number.isFinite(imageData.width) &&
            Number.isFinite(imageData.height) &&
            imageData.width === this.canvas.width &&
            imageData.height === this.canvas.height
        );
}

function scalePageSnapshotToCanvas(imageData) {
        if (!imageData || typeof document === 'undefined' || typeof document.createElement !== 'function') {
            return null;
        }

        try {
            const source = document.createElement('canvas');
            source.width = imageData.width;
            source.height = imageData.height;
            const sourceCtx = source.getContext?.('2d');
            if (!sourceCtx?.putImageData) {
                return null;
            }
            sourceCtx.putImageData(imageData, 0, 0);

            const target = document.createElement('canvas');
            target.width = this.canvas.width;
            target.height = this.canvas.height;
            const targetCtx = target.getContext?.('2d');
            if (!targetCtx?.drawImage || !targetCtx?.getImageData) {
                return null;
            }
            targetCtx.drawImage(
                source,
                0,
                0,
                imageData.width,
                imageData.height,
                0,
                0,
                target.width,
                target.height
            );
            return targetCtx.getImageData(0, 0, target.width, target.height);
        } catch (error) {
            console.warn('Failed to scale page snapshot for the current canvas size:', error);
            return null;
        }
}

function restorePageSnapshot(pageIndex) {
        const imageData = this.pages[pageIndex];
        if (!imageData) {
            return false;
        }

        const snapshot = isPageSnapshotCompatible.call(this, imageData)
            ? imageData
            : scalePageSnapshotToCanvas.call(this, imageData);
        if (!snapshot) {
            return false;
        }

        clearCanvasPixels.call(this);
        this.ctx.putImageData(snapshot, 0, 0);
        return true;
}

function saveCurrentPageSnapshot() {
        // Finalize any in-progress stroke first — a second finger can tap the
        // page-switch buttons mid-stroke, and the half stroke must neither be
        // carried into the next page's stroke list nor left on this page as
        // orphan pixels missing from its vector scene.
        if (this.drawingEngine?.isDrawing) {
            this.drawingEngine.stopDrawing?.();
        }
        if (this.currentPage > 0 && this.currentPage <= this.pages.length) {
            this.pages[this.currentPage - 1] = this.ctx.getImageData(0, 0, this.canvas.width, this.canvas.height);
        }
        this.savePageBackground?.(this.currentPage);
        this.teachingToolsManager?.saveCurrentPageState?.(this.currentPage);
        this.saveCurrentPageScene?.(this.currentPage);
        touchPageSnapshot.call(this, this.currentPage);
        enforcePageBitmapMemoryBudget.call(this);
}

function snapshotInheritedBackgroundForNewPage(pageNumber) {
        if (pageNumber > 0) {
            this.savePageBackground?.(pageNumber);
        }
}

// Deleting a page shifts every page-number-keyed structure down so later
// pages keep their content under their new numbers. The deleted page's
// entries drop; pages before it are untouched.
function shiftPageIndexedStateAfterDeletion(deletedPageNumber) {
        const shiftRecordMap = (map) => {
            if (!map || typeof map !== 'object') {
                return;
            }
            const shifted = {};
            Object.keys(map).forEach((key) => {
                const pageNumber = Number(key);
                if (!Number.isInteger(pageNumber)) {
                    shifted[key] = map[key];
                    return;
                }
                if (pageNumber === deletedPageNumber) {
                    return;
                }
                shifted[pageNumber > deletedPageNumber ? pageNumber - 1 : pageNumber] = map[key];
            });
            Object.keys(map).forEach((key) => {
                delete map[key];
            });
            Object.keys(shifted).forEach((key) => {
                map[key] = shifted[key];
            });
        };

        shiftRecordMap(this.pageBackgrounds);
        persistPageBackgrounds.call(this);
        this.teachingToolsManager?.shiftPageToolStatesAfterDeletion?.(deletedPageNumber);
        shiftRecordMap(this.pageScenes);

        if (this.pageRasterFallbackPages instanceof Set) {
            const shiftedFallbacks = new Set();
            this.pageRasterFallbackPages.forEach((pageNumber) => {
                if (pageNumber === deletedPageNumber) return;
                shiftedFallbacks.add(pageNumber > deletedPageNumber ? pageNumber - 1 : pageNumber);
            });
            this.pageRasterFallbackPages = shiftedFallbacks;
        }
        const shiftNumberKeyedMap = (map) => {
            if (!(map instanceof Map)) {
                return;
            }
            const shifted = new Map();
            map.forEach((value, pageNumber) => {
                if (pageNumber === deletedPageNumber) return;
                shifted.set(pageNumber > deletedPageNumber ? pageNumber - 1 : pageNumber, value);
            });
            map.clear();
            shifted.forEach((value, pageNumber) => {
                map.set(pageNumber, value);
            });
        };
        shiftNumberKeyedMap(this.pageRasterFallbackBases);
        shiftNumberKeyedMap(this.pageRasterFallbackScaledBases);
        shiftNumberKeyedMap(this.pageSnapshotAccessOrder);
}

function deletePage(pageNumber) {
        if (!Array.isArray(this.pages) || this.pages.length <= 1) {
            return false;
        }
        const target = normalizePageNumber(pageNumber, this.currentPage);
        if (!Number.isInteger(target) || target < 1 || target > this.pages.length) {
            return false;
        }
        // Capture the CURRENT page first (bitmap, scene, background, tools):
        // if it sits after the deleted page its state moves to a new number.
        // If it IS the deleted page, the captured entries drop in the shift —
        // deletion is by design not undoable, same as page creation.
        saveCurrentPageSnapshot.call(this);
        this.pages.splice(target - 1, 1);
        shiftPageIndexedStateAfterDeletion.call(this, target);
        if (this.currentPage > target) {
            this.currentPage -= 1;
        } else if (this.currentPage === target) {
            this.currentPage = Math.min(this.currentPage, this.pages.length);
        }
        this.loadPage(this.currentPage);
        this.updatePaginationUI();
        return true;
}

// Inserting a page shifts every page-number-keyed structure at/after the
// insertion point UP one so later pages keep their content under their new
// numbers — the mirror of shiftPageIndexedStateAfterDeletion. The insertion
// slot itself is left empty for the caller to fill.
function shiftPageIndexedStateAfterInsertion(insertedPageNumber) {
        const shiftRecordMap = (map) => {
            if (!map || typeof map !== 'object') {
                return;
            }
            const shifted = {};
            Object.keys(map).forEach((key) => {
                const pageNumber = Number(key);
                if (!Number.isInteger(pageNumber)) {
                    shifted[key] = map[key];
                    return;
                }
                shifted[pageNumber >= insertedPageNumber ? pageNumber + 1 : pageNumber] = map[key];
            });
            Object.keys(map).forEach((key) => {
                delete map[key];
            });
            Object.keys(shifted).forEach((key) => {
                map[key] = shifted[key];
            });
        };

        shiftRecordMap(this.pageBackgrounds);
        this.teachingToolsManager?.shiftPageToolStatesAfterInsertion?.(insertedPageNumber);
        shiftRecordMap(this.pageScenes);

        if (this.pageRasterFallbackPages instanceof Set) {
            const shiftedFallbacks = new Set();
            this.pageRasterFallbackPages.forEach((pageNumber) => {
                shiftedFallbacks.add(pageNumber >= insertedPageNumber ? pageNumber + 1 : pageNumber);
            });
            this.pageRasterFallbackPages = shiftedFallbacks;
        }
        const shiftNumberKeyedMap = (map) => {
            if (!(map instanceof Map)) {
                return;
            }
            const shifted = new Map();
            map.forEach((value, pageNumber) => {
                shifted.set(pageNumber >= insertedPageNumber ? pageNumber + 1 : pageNumber, value);
            });
            map.clear();
            shifted.forEach((value, pageNumber) => {
                map.set(pageNumber, value);
            });
        };
        shiftNumberKeyedMap(this.pageRasterFallbackBases);
        shiftNumberKeyedMap(this.pageRasterFallbackScaledBases);
        shiftNumberKeyedMap(this.pageSnapshotAccessOrder);
}

// Duplicate the CURRENT page: an identical copy is inserted directly after
// it and becomes the current page, ready to be reworked (variant exercises,
// retry pages). Only the current page can be duplicated — the copy's scene
// is captured from the live canvas. Like creation and deletion, duplication
// does not enter undo history; delete the copy to undo it.
function duplicatePage(pageNumber) {
        if (!Array.isArray(this.pages) || this.pages.length === 0) {
            return false;
        }
        const source = normalizePageNumber(pageNumber, this.currentPage);
        if (!Number.isInteger(source) || source < 1 || source > this.pages.length) {
            return false;
        }
        if (source !== this.currentPage) {
            return false;
        }
        if (this.pages.length >= MAX_PAGES) {
            console.warn(`Cannot duplicate page: maximum of ${MAX_PAGES} pages reached.`);
            this.updatePaginationUI();
            return false;
        }
        // Finalize the live page first so its bitmap, scene, background and
        // tool snapshots are current, then capture fresh (non-aliased) copies
        // of the entries the duplicate will inherit.
        saveCurrentPageSnapshot.call(this);
        const target = source + 1;

        const sourceBackground = this.pageBackgrounds?.[source];
        const clonedBackground = sourceBackground !== undefined ? cloneSerializable(sourceBackground) : undefined;
        // Prefer a live capture (fresh objects, image elements kept); fall
        // back to cloning the stored entry when the scene runtime is absent.
        const clonedScene = window.AboardPageSceneRuntime?.capturePageScene?.(this, source)
            || (() => {
                const stored = this.pageScenes?.[String(source)];
                if (!stored) {
                    return null;
                }
                const cloned = cloneSerializable(stored);
                cloned.pageNumber = target;
                return cloned;
            })();
        const sourceFallbackTracked = this.pageRasterFallbackPages instanceof Set
            && this.pageRasterFallbackPages.has(source);
        const sourceFallbackBase = sourceFallbackTracked && this.pageRasterFallbackBases instanceof Map
            ? this.pageRasterFallbackBases.get(source)
            : null;

        // The inserted slot shares the source's snapshot reference: page
        // slots are replaced wholesale on every save, never mutated, so the
        // two pages cannot corrupt each other.
        this.pages.splice(target - 1, 0, this.pages[source - 1] ?? null);
        shiftPageIndexedStateAfterInsertion.call(this, target);

        if (clonedBackground !== undefined) {
            this.pageBackgrounds[target] = clonedBackground;
        }
        persistPageBackgrounds.call(this);
        if (clonedScene) {
            this.pageScenes[String(target)] = clonedScene;
        }
        if (sourceFallbackTracked && sourceFallbackBase) {
            this.pageRasterFallbackPages.add(target);
            this.pageRasterFallbackBases.set(target, sourceFallbackBase);
        }
        this.teachingToolsManager?.duplicatePageToolStates?.(source, target);

        this.currentPage = target;
        this.loadPage(this.currentPage);
        this.updatePaginationUI();
        return true;
}

function resetTransientBackgroundMediaState(backgroundManager) {
        if (!backgroundManager || typeof backgroundManager !== 'object') {
            return;
        }

        backgroundManager.backgroundImageLoadToken = (backgroundManager.backgroundImageLoadToken || 0) + 1;
        backgroundManager.stopGifInstance?.();
        backgroundManager.currentGifLoop = 0;
        backgroundManager.isImagePaused = false;
        backgroundManager.imageStaticData = null;
}

function addPage() {
        // Always in pagination mode, no need to check

        if (this.pages.length >= MAX_PAGES) {
            console.warn(`Cannot add page: maximum of ${MAX_PAGES} pages reached.`);
            this.updatePaginationUI();
            return;
        }

        // Save current page
        saveCurrentPageSnapshot.call(this);

        // Create new blank page
        this.pages.push(null);
        this.currentPage = this.pages.length;

        // Clear canvas for new page
        clearCanvasPixels.call(this);
        snapshotInheritedBackgroundForNewPage.call(this, this.currentPage);
        this.restorePageScene?.(this.currentPage);
        // A brand-new page has an empty tool snapshot; swapping clears the
        // outgoing page's overlays so they cannot be serialized into the new
        // page's snapshot on the next switch (loadPage does the same).
        this.teachingToolsManager?.restorePageState?.(this.currentPage);
        this.historyManager.reset?.();
        this.historyManager.saveState();
        touchPageSnapshot.call(this, this.currentPage);
        enforcePageBitmapMemoryBudget.call(this);
        this.updatePaginationUI();

}

function prevPage() {
        if (this.currentPage <= 1) return;
        
        // Save current page and background
        saveCurrentPageSnapshot.call(this);
        
        // Go to previous page
        this.currentPage--;
        this.loadPage(this.currentPage);
        this.updatePaginationUI();
    
}

function nextPage() {
        if (this.currentPage >= this.pages.length) {
            return addPage.call(this);
        }
        saveCurrentPageSnapshot.call(this);
        this.currentPage++;
        this.loadPage(this.currentPage);
        this.updatePaginationUI();
}

function goToPage(pageNumber, options = {}) {
        const requestedPage = normalizePageNumber(pageNumber, this.currentPage);
        const normalizedPage = options.allowCreate === false
            ? Math.min(requestedPage, Math.max(1, this.pages.length))
            : requestedPage;
        if (normalizedPage === this.currentPage) {
            this.updatePaginationUI();
            return;
        }
        
        // Save current page and background
        saveCurrentPageSnapshot.call(this);
        
        // Create new pages if needed; persist inherited backgrounds once after the batch.
        const isCreatingPages = normalizedPage > this.pages.length;
        while (normalizedPage > this.pages.length) {
            this.pages.push(null);
            recordPageBackground.call(this, this.pages.length);
        }
        if (isCreatingPages) {
            persistPageBackgrounds.call(this);
        }
        
        this.currentPage = normalizedPage;
        const pendingBackgroundPromise = this.loadPage(this.currentPage);
        this.updatePaginationUI();
        return pendingBackgroundPromise;
    
}

function loadPage(pageNumber) {
        const pageIndex = pageNumber - 1;
        let restoredSnapshot = false;
        if (pageNumber > 0 && pageNumber <= this.pages.length && this.pages[pageIndex]) {
            restoredSnapshot = restorePageSnapshot.call(this, pageIndex);
            if (!restoredSnapshot) {
                clearCanvasPixels.call(this);
            }
        } else {
            clearCanvasPixels.call(this);
        }
        const restoredScene = this.restorePageScene?.(pageNumber);
        const rasterFallbackBase = getPageRasterFallbackBase.call(this, pageNumber);
        if (rasterFallbackBase) {
            clearCanvasPixels.call(this);
            this.ctx.putImageData(rasterFallbackBase, 0, 0);
            if (restoredScene) {
                this.drawingEngine.renderScene?.(this.insertTextManager || null);
            }
        } else if (!restoredSnapshot && restoredScene) {
            this.selectionManager?.redrawCanvas?.();
        }
        // Reset undo history when switching pages so undo cannot leak pixels across pages.
        this.historyManager.reset?.();
        this.historyManager.saveState();
        
        // Restore page-specific background if exists; async callers can await it.
        const pendingBackgroundPromise = Promise.resolve(this.restorePageBackground(pageNumber));
        // Swap the teaching tool overlays to the target page's snapshot
        // (the outgoing page was captured in saveCurrentPageSnapshot).
        this.teachingToolsManager?.restorePageState?.(pageNumber);
        this._pendingBackgroundPromise = pendingBackgroundPromise;
        this.drawingEngine.updateOffCanvasImageMirrors(this.insertTextManager?.textObjects || []);
        touchPageSnapshot.call(this, pageNumber);
        enforcePageBitmapMemoryBudget.call(this);

        // Save session state (current page change)
        this.saveSessionDebounced();
        return pendingBackgroundPromise;
    
}

async function goToPageAsync(pageNumber, options = {}) {
        const pendingBackgroundPromise = goToPage.call(this, pageNumber, options) || this._pendingBackgroundPromise;
        if (pendingBackgroundPromise) {
            await pendingBackgroundPromise;
        }
}

function recordPageBackground(pageNumber) {
        // Save current background settings for this page (in-memory only)
        this.pageBackgrounds[pageNumber] = {
            backgroundColor: this.backgroundManager.backgroundColor,
            backgroundPattern: this.backgroundManager.backgroundPattern,
            bgOpacity: this.backgroundManager.bgOpacity,
            patternIntensity: this.backgroundManager.patternIntensity,
            patternDensity: this.backgroundManager.patternDensity,
            coordinateOriginX: this.backgroundManager.coordinateOriginX,
            coordinateOriginY: this.backgroundManager.coordinateOriginY,
            coordinateOverlayState: this.backgroundManager.getCoordinateOverlayState(),
            backgroundImageData: shareBackgroundImagePayload(this, this.backgroundManager.backgroundImageData),
            imageSize: this.backgroundManager.imageSize,
            imageTransform: (window.safeDeepClone || ((v) => JSON.parse(JSON.stringify(v))))(this.backgroundManager.imageTransform),
            gifLoopCount: this.backgroundManager.gifLoopCount,
            backgroundOutsideLayerOrder: this.backgroundManager.backgroundOutsideLayerOrder
        };
}

function persistPageBackgrounds() {
        pruneSharedBackgroundImagePool(this);
        try {
            const pool = this.sharedPageBackgroundImages;
            if (pool instanceof Map && pool.size > 0) {
                localStorage.setItem('sharedPageBackgroundImages', JSON.stringify(Object.fromEntries(pool)));
            } else {
                localStorage.removeItem('sharedPageBackgroundImages');
            }
            localStorage.setItem('pageBackgrounds', JSON.stringify(this.pageBackgrounds));
        } catch (e) {
            console.warn('Failed to save page backgrounds to localStorage (quota exceeded?):', e);
        }
}

function savePageBackground(pageNumber) {
        recordPageBackground.call(this, pageNumber);
        persistPageBackgrounds.call(this);

}

// Imported project packages carry one full backgroundImageData payload per
// page (see ProjectManager.inflateBackgroundFromPackage). Routing them through
// shareBackgroundImagePayload keeps the per-page map compact so a re-imported
// project cannot reintroduce the N×payload localStorage blowup fixed on
// 2026-09-05. Returns false when the board state is unusable so callers can
// fall back to their own persistence.
function sharePageBackgroundPayloads(board) {
        const pageBackgrounds = board?.pageBackgrounds;
        if (!pageBackgrounds || typeof pageBackgrounds !== 'object') {
            return false;
        }
        Object.values(pageBackgrounds).forEach((background) => {
            if (background && typeof background === 'object') {
                background.backgroundImageData = shareBackgroundImagePayload(board, background.backgroundImageData);
            }
        });
        persistPageBackgrounds.call(board);
        return true;
}

function restorePageBackground(pageNumber) {
        // Restore background settings for this page.
        // Returns a Promise that resolves after async image backgrounds render.
        // Generation token: any newer restore invalidates pending async image loads.
        const loadToken = (this._backgroundLoadToken = (this._backgroundLoadToken || 0) + 1);
        if (this.pageBackgrounds[pageNumber]) {
            const storedBackground = this.pageBackgrounds[pageNumber];
            // Resolve compact shared-image references before normalization so
            // the background manager only ever sees real payloads.
            const bg = normalizeBackgroundState(this.backgroundManager, {
                ...storedBackground,
                backgroundImageData: resolveSharedBackgroundImage(this, storedBackground.backgroundImageData)
            });
            resetTransientBackgroundMediaState(this.backgroundManager);
            const mediaLoadToken = this.backgroundManager.backgroundImageLoadToken;
            this.backgroundManager.backgroundImage = null;
            this.backgroundManager.backgroundColor = bg.backgroundColor;
            this.backgroundManager.backgroundPattern = bg.backgroundPattern;
            this.backgroundManager.bgOpacity = bg.bgOpacity;
            this.backgroundManager.patternIntensity = bg.patternIntensity;
            this.backgroundManager.patternDensity = bg.patternDensity;
            this.backgroundManager.backgroundImageData = bg.backgroundImageData;
            this.backgroundManager.imageSize = bg.imageSize;
            
            // Restore enhanced background state
            if (typeof bg.coordinateOriginX !== 'undefined') {
                this.backgroundManager.coordinateOriginX = bg.coordinateOriginX;
                this.backgroundManager.coordinateOriginY = bg.coordinateOriginY;
            }
            this.backgroundManager.setCoordinateOverlayState(bg.coordinateOverlayState, { persist: false, redraw: false });
            this.backgroundManager.imageTransform = cloneSerializable(bg.imageTransform);
            if (typeof bg.gifLoopCount !== 'undefined') this.backgroundManager.gifLoopCount = bg.gifLoopCount;
            if (typeof bg.backgroundOutsideLayerOrder !== 'undefined') {
                this.backgroundManager.backgroundOutsideLayerOrder = bg.backgroundOutsideLayerOrder;
            }

            // Load image if exists
            if (bg.backgroundImageData && bg.backgroundPattern === 'image') {
                return new Promise((resolve) => {
                    const img = new Image();
                    img.onload = () => {
                        if (loadToken !== this._backgroundLoadToken
                            || mediaLoadToken !== this.backgroundManager.backgroundImageLoadToken
                            || bg.backgroundImageData !== this.backgroundManager.backgroundImageData
                            || this.backgroundManager.backgroundPattern !== 'image') {
                            // A newer page restore or background selection won;
                            // drop this stale decode result.
                            resolve();
                            return;
                        }
                        this.backgroundManager.backgroundImage = img;
                        this.backgroundManager.drawBackground();
                        this.updateBackgroundUI();
                        resolve();
                    };
                    img.onerror = () => {
                        console.warn('Failed to load page background image');
                        if (loadToken === this._backgroundLoadToken
                            && mediaLoadToken === this.backgroundManager.backgroundImageLoadToken
                            && bg.backgroundImageData === this.backgroundManager.backgroundImageData
                            && this.backgroundManager.backgroundPattern === 'image') {
                            this.backgroundManager.drawBackground();
                            this.updateBackgroundUI();
                        }
                        resolve();
                    };
                    img.src = bg.backgroundImageData;
                });
            } else {
                this.backgroundManager.drawBackground();
                this.updateBackgroundUI();
            }
        } else {
            // Use default/global background settings
            this.backgroundManager.drawBackground();
            this.updateBackgroundUI();
        }

        return Promise.resolve();
}

function updatePaginationUI() {
        const pageInput = document.getElementById('page-input');
        const pageTotal = document.getElementById('page-total');
        const prevBtn = document.getElementById('prev-page-btn');
        const nextOrAddBtn = document.getElementById('next-or-add-page-btn');

        if (pageInput) {
            pageInput.value = this.currentPage;
            pageInput.max = this.pages.length;
        }
        if (pageTotal) {
            pageTotal.textContent = `/ ${this.pages.length}`;
        }
        const classroomAddBtn = document.getElementById('classroom-add-page-action');
        if (classroomAddBtn) {
            classroomAddBtn.disabled = this.pages.length >= MAX_PAGES;
        }
        if (!prevBtn || !nextOrAddBtn) {
            return;
        }
        
        prevBtn.disabled = this.currentPage <= 1;
        nextOrAddBtn.disabled = this.currentPage >= this.pages.length && this.pages.length >= MAX_PAGES;

        // Deleting the only page would leave nothing to draw on.
        const deletePageBtn = document.getElementById('delete-page-btn');
        if (deletePageBtn) {
            deletePageBtn.disabled = this.pages.length <= 1;
        }

        // Duplicating past the 300-page cap is refused; reflect it up front.
        const duplicatePageBtn = document.getElementById('duplicate-page-btn');
        if (duplicatePageBtn) {
            duplicatePageBtn.disabled = this.pages.length >= MAX_PAGES;
        }
        
        // Update button icon and title based on whether we're on the last page
        // Also show "+" icon when there's only one page total
        if (this.currentPage >= this.pages.length || this.pages.length === 1) {
            // Show add icon
            nextOrAddBtn.innerHTML = `
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                    <line x1="12" y1="5" x2="12" y2="19"></line>
                    <line x1="5" y1="12" x2="19" y2="12"></line>
                </svg>
            `;
            const label = window.i18n ? window.i18n.t('page.newPage') : 'New Page';
            nextOrAddBtn.title = label;
            nextOrAddBtn.setAttribute('aria-label', label);
            nextOrAddBtn.setAttribute('data-i18n-title', 'page.newPage');
        } else {
            // Show next icon
            nextOrAddBtn.innerHTML = `
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                    <polyline points="9 18 15 12 9 6"></polyline>
                </svg>
            `;
            const label = window.i18n ? window.i18n.t('page.next') : 'Next Page';
            nextOrAddBtn.title = label;
            nextOrAddBtn.setAttribute('aria-label', label);
            nextOrAddBtn.setAttribute('data-i18n-title', 'page.next');
        }
    
}

window.AboardPaginationRuntime = {
    normalizePageNumber,
    resolveSharedBackgroundImage,
    getSharedImageSignature,
    sharePageBackgroundPayloads,
    addPage(board) {
        return addPage.call(board);
    },
    prevPage(board) {
        return prevPage.call(board);
    },
    nextPage(board) {
        return nextPage.call(board);
    },
    nextOrAddPage(board) {
        return nextPage.call(board);
    },
    deletePage(board, pageNumber) {
        return deletePage.call(board, pageNumber);
    },
    duplicatePage(board, pageNumber) {
        return duplicatePage.call(board, pageNumber);
    },
    goToPage(board, pageNumber, options) {
        return goToPage.call(board, pageNumber, options);
    },
    goToPageAsync(board, pageNumber, options) {
        return goToPageAsync.call(board, pageNumber, options);
    },
    loadPage(board, pageNumber) {
        return loadPage.call(board, pageNumber);
    },
    savePageBackground(board, pageNumber) {
        return savePageBackground.call(board, pageNumber);
    },
    restorePageBackground(board, pageNumber) {
        return restorePageBackground.call(board, pageNumber);
    },
    updatePaginationUI(board) {
        return updatePaginationUI.call(board);
    },
    enforcePageBitmapMemoryBudget(board) {
        return enforcePageBitmapMemoryBudget.call(board);
    },
    canRegeneratePageBitmap(board, pageNumber) {
        return isPageSceneRasterRegenerable.call(board, pageNumber);
    },
    getPageRasterFallbackBase(board, pageNumber) {
        return getPageRasterFallbackBase.call(board, pageNumber);
    }
};
