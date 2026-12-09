// The lesson stopwatch measures elapsed time, so it must read a monotonic
// clock: classroom all-in-one panels NTP-sync mid-lesson and the wall clock
// snaps, which would inflate or rewind the accumulated time. performance
// .now() is monotonic; Date.now() is only the fallback for environments
// without the Performance API.
function getMonotonicTimestamp() {
    return typeof performance !== 'undefined' && typeof performance.now === 'function'
        ? performance.now()
        : Date.now();
}

class ClassroomModeManager {
    constructor(board) {
        this.board = board;
        this.isActive = false;
        this.isTimerRunning = false;
        this.elapsedSeconds = 0;
        this.accumulatedMs = 0;
        this.runStartTimestamp = 0;
        this.timerInterval = null;
        this.bound = false;
        this.supportedTools = new Set(['pen', 'eraser', 'select', 'pan']);
        this.isLaserActive = false;
        this.laserPointerId = null;
        this.laserPoints = [];
        this.currentLaserPoint = null;
        this.laserFrameId = 0;
        this.laserTrailLifetime = 800;
        this.laserContext = null;

        this.elements = {
            bar: document.getElementById('classroom-mode-bar'),
            modeStatus: document.getElementById('classroom-mode-status'),
            laserBtn: document.getElementById('classroom-laser-btn'),
            laserOverlay: document.getElementById('classroom-laser-overlay'),
            penSettingsBtn: document.getElementById('classroom-pen-settings-btn'),
            penSettings: document.getElementById('classroom-pen-settings'),
            penSizeSlider: document.getElementById('classroom-pen-size-slider'),
            penSizeValue: document.getElementById('classroom-pen-size-value'),
            undoBtn: document.getElementById('classroom-undo-btn'),
            redoBtn: document.getElementById('classroom-redo-btn'),
            prevPageBtn: document.getElementById('classroom-prev-page-btn'),
            pageStatus: document.getElementById('classroom-page-status'),
            nextPageBtn: document.getElementById('classroom-next-page-btn'),
            timerDisplay: document.getElementById('classroom-timer-display'),
            timerToggleBtn: document.getElementById('classroom-timer-toggle-btn'),
            timerResetBtn: document.getElementById('classroom-timer-reset-btn'),
            actionsBtn: document.getElementById('classroom-actions-btn'),
            actionsPanel: document.getElementById('classroom-actions-panel'),
            fullscreenBtn: document.getElementById('classroom-fullscreen-btn'),
            exitBtn: document.getElementById('classroom-exit-btn'),
            returnFocusBtn: document.getElementById('more-btn')
        };
        this.toolButtons = Array.from(document.querySelectorAll?.('[data-classroom-tool]') || []);
        this.colorButtons = Array.from(document.querySelectorAll?.('[data-classroom-color]') || []);
        this.actionButtons = Array.from(document.querySelectorAll?.('[data-classroom-action]') || []);

        if (this.elements.laserOverlay) {
            this.elements.laserOverlay.hidden = true;
            this.elements.laserOverlay.setAttribute('hidden', '');
        }

        this.bindEvents();
        this.syncBoardState();
        this.updateLocalizedLabels();
    }

    bindEvents() {
        if (this.bound) {
            return;
        }
        this.bound = true;

        this.toolButtons.forEach((button) => {
            button.addEventListener('click', () => this.selectTool(button.dataset.classroomTool));
        });
        this.elements.laserBtn?.addEventListener('click', () => {
            this.setLaserActive(!this.isLaserActive);
        });
        this.colorButtons.forEach((button) => {
            button.addEventListener('click', () => this.setColor(button.dataset.classroomColor));
        });
        this.elements.penSettingsBtn?.addEventListener('click', () => this.togglePenSettings());
        this.elements.penSizeSlider?.addEventListener('input', (event) => this.setPenSize(event));
        this.elements.undoBtn?.addEventListener('click', () => this.runHistoryAction('undo'));
        this.elements.redoBtn?.addEventListener('click', () => this.runHistoryAction('redo'));
        this.elements.prevPageBtn?.addEventListener('click', () => this.goToPreviousPage());
        this.elements.nextPageBtn?.addEventListener('click', () => this.goToNextPage());
        this.elements.timerToggleBtn?.addEventListener('click', () => this.toggleTimer());
        this.elements.timerResetBtn?.addEventListener('click', () => this.resetTimer());
        this.elements.actionsBtn?.addEventListener('click', () => this.toggleActions());
        this.actionButtons.forEach((button) => {
            button.addEventListener('click', () => this.runClassroomAction(button.dataset.classroomAction));
        });
        this.elements.fullscreenBtn?.addEventListener('click', () => this.toggleFullscreen());
        this.elements.exitBtn?.addEventListener('click', () => this.exit());

        window.addEventListener('localeChanged', () => this.updateLocalizedLabels());
        document.addEventListener('pointerup', () => {
            if (this.isActive) {
                this.syncBoardState();
            }
        });
        document.addEventListener('keyup', () => {
            if (this.isActive) {
                this.syncBoardState();
            }
        });
        document.addEventListener('pointerdown', (event) => {
            const target = event.target;
            if (this.isPenSettingsOpen()
                && !target?.closest?.('#classroom-pen-settings, #classroom-pen-settings-btn')) {
                this.setPenSettingsOpen(false);
            }
            if (this.isActionsOpen()
                && !target?.closest?.('#classroom-actions-panel, #classroom-actions-btn')) {
                this.setActionsOpen(false);
            }
        }, true);
        document.addEventListener('keydown', (event) => this.handleKeydown(event), true);
        document.addEventListener('fullscreenchange', () => this.updateFullscreenState());
        ['pointerdown', 'pointermove', 'pointerup', 'pointercancel'].forEach((eventName) => {
            document.addEventListener(eventName, (event) => {
                this.handleLaserPointerEvent(eventName, event);
            }, { capture: true, passive: false });
        });
        document.addEventListener('pointerout', (event) => this.handleLaserPointerOut(event), true);
        document.addEventListener('visibilitychange', () => {
            if (document.hidden) {
                this.clearLaserTrail();
            }
        });
        window.addEventListener('resize', () => this.resizeLaserOverlay());
        window.addEventListener('blur', () => this.clearLaserTrail());
    }

    handleKeydown(event) {
        if (event.key !== 'Escape' || !this.isActive) {
            return;
        }
        if (this.isActionsOpen()) {
            event.preventDefault();
            event.stopPropagation?.();
            this.setActionsOpen(false);
            this.elements.actionsBtn?.focus?.({ preventScroll: true });
            return;
        }
        if (this.isPenSettingsOpen()) {
            event.preventDefault();
            event.stopPropagation?.();
            this.setPenSettingsOpen(false);
            this.elements.penSettingsBtn?.focus?.({ preventScroll: true });
            return;
        }
        if (this.isLaserActive) {
            event.preventDefault();
            event.stopPropagation?.();
            this.setLaserActive(false);
            this.elements.laserBtn?.focus?.({ preventScroll: true });
            return;
        }
        if (this.hasBlockingOverlay()) {
            return;
        }
        event.preventDefault();
        this.exit();
    }

    hasBlockingOverlay() {
        return Boolean(document.querySelector?.(
            '.timer-fullscreen-modal.show, .time-fullscreen-modal.show, .modal.show, '
            + '[role="dialog"][aria-modal="true"].show, '
            + '#timer-settings-modal.show, #time-display-settings-modal.show'
        ));
    }

    enter() {
        if (this.isActive) {
            this.syncBoardState();
            return;
        }

        this.isActive = true;
        const currentTool = this.board.drawingEngine?.currentTool;
        if (!this.supportedTools.has(currentTool)) {
            this.board.exitShapeMode?.();
            this.board.setTool?.('pen', false);
        }
        this.closeTransientSurfaces();
        document.body?.classList.add('classroom-mode-active');
        this.elements.bar?.removeAttribute('hidden');
        if (this.elements.bar) {
            this.elements.bar.hidden = false;
        }
        this.syncBoardState();
        this.updateLocalizedLabels();
        this.emitModeChange(true);

        this.elements.bar?.focus?.({ preventScroll: true });
    }

    exit() {
        if (!this.isActive) {
            return;
        }

        this.setLaserActive(false);
        this.isActive = false;
        this.setPenSettingsOpen(false);
        this.setActionsOpen(false);
        document.body?.classList.remove('classroom-mode-active');
        if (this.elements.bar) {
            this.elements.bar.hidden = true;
            this.elements.bar.setAttribute('hidden', '');
        }
        this.pauseTimer();
        this.updateTimerDisplay();
        this.board.updatePaginationUI?.();
        this.emitModeChange(false);
        this.elements.returnFocusBtn?.focus?.({ preventScroll: true });
    }

    toggle() {
        if (this.isActive) {
            this.exit();
            return;
        }
        this.enter();
    }

    closeTransientSurfaces() {
        this.setPenSettingsOpen(false);
        this.setActionsOpen(false);
        ['config-area', 'feature-area', 'time-display-area', 'timer-settings-modal'].forEach((id) => {
            document.getElementById(id)?.classList.remove('show');
        });
        this.board.toggleCoordinateSettingsPanel?.(false);
        this.board.toggleCoordinatePointPanel?.(false);
    }

    setLaserActive(active) {
        const shouldActivate = Boolean(active && this.isActive);
        if (this.isLaserActive === shouldActivate) {
            this.updateToolState();
            return;
        }

        this.isLaserActive = shouldActivate;
        this.laserPointerId = null;
        if (shouldActivate) {
            this.closeTransientSurfaces();
            this.resizeLaserOverlay();
            if (this.elements.laserOverlay) {
                this.elements.laserOverlay.hidden = false;
                this.elements.laserOverlay.removeAttribute('hidden');
            }
            document.body?.classList.add('classroom-laser-active');
        } else {
            document.body?.classList.remove('classroom-laser-active');
            this.clearLaserTrail();
            if (this.elements.laserOverlay) {
                this.elements.laserOverlay.hidden = true;
                this.elements.laserOverlay.setAttribute('hidden', '');
            }
        }
        this.updateToolState();
    }

    resizeLaserOverlay() {
        const overlay = this.elements.laserOverlay;
        if (!overlay) {
            return;
        }
        const pixelRatio = Math.max(1, Math.min(3, Number(window.devicePixelRatio) || 1));
        const width = Math.max(1, Number(window.innerWidth) || 1);
        const height = Math.max(1, Number(window.innerHeight) || 1);
        overlay.width = Math.round(width * pixelRatio);
        overlay.height = Math.round(height * pixelRatio);
        this.laserContext = overlay.getContext?.('2d') || null;
        this.laserContext?.setTransform?.(pixelRatio, 0, 0, pixelRatio, 0, 0);
        if (this.isLaserActive) {
            this.renderLaserFrame();
        }
    }

    handleLaserPointerEvent(eventName, event) {
        if (!this.isActive || !this.isLaserActive || event?.isPrimary === false) {
            return;
        }
        if (this.hasBlockingOverlay()) {
            this.setLaserActive(false);
            return;
        }
        if (event.target?.closest?.('#classroom-mode-bar')) {
            if (eventName === 'pointermove' && event.pointerType === 'mouse') {
                this.currentLaserPoint = null;
                this.scheduleLaserFrame();
            }
            return;
        }

        const pointerType = event.pointerType || 'mouse';
        if (eventName === 'pointerdown') {
            if (event.button !== undefined && event.button !== 0) {
                return;
            }
            this.laserPointerId = event.pointerId ?? null;
            this.appendLaserPoint(event.clientX, event.clientY);
            this.consumeLaserEvent(event);
            return;
        }

        if (eventName === 'pointermove') {
            const isMouseHover = pointerType === 'mouse' && (event.buttons === undefined || event.buttons <= 1);
            const isContactPointer = this.laserPointerId !== null && event.pointerId === this.laserPointerId;
            if (!isMouseHover && !isContactPointer) {
                return;
            }
            this.appendLaserPoint(event.clientX, event.clientY);
            this.consumeLaserEvent(event);
            return;
        }

        const isTrackedPointer = this.laserPointerId !== null && event.pointerId === this.laserPointerId;
        if (!isTrackedPointer && pointerType !== 'mouse') {
            return;
        }
        this.laserPointerId = null;
        if (pointerType === 'mouse' && eventName === 'pointerup') {
            this.appendLaserPoint(event.clientX, event.clientY);
        } else {
            this.currentLaserPoint = null;
            this.scheduleLaserFrame();
        }
        this.consumeLaserEvent(event);
    }

    handleLaserPointerOut(event) {
        if (!this.isLaserActive || event.pointerType !== 'mouse' || event.relatedTarget) {
            return;
        }
        this.currentLaserPoint = null;
        this.scheduleLaserFrame();
    }

    consumeLaserEvent(event) {
        event.preventDefault?.();
        event.stopImmediatePropagation?.();
    }

    prefersReducedMotion() {
        return window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches === true;
    }

    appendLaserPoint(x, y) {
        if (!Number.isFinite(x) || !Number.isFinite(y)) {
            return;
        }
        const point = { x, y, time: Date.now() };
        this.currentLaserPoint = point;
        if (this.prefersReducedMotion()) {
            this.laserPoints = [];
        } else {
            const minimumTime = point.time - this.laserTrailLifetime;
            this.laserPoints = this.laserPoints.filter((entry) => entry.time >= minimumTime);
            this.laserPoints.push(point);
        }
        this.scheduleLaserFrame();
    }

    scheduleLaserFrame() {
        if (this.laserFrameId) {
            return;
        }
        if (typeof window.requestAnimationFrame !== 'function') {
            this.renderLaserFrame();
            return;
        }
        this.laserFrameId = window.requestAnimationFrame(() => {
            this.laserFrameId = 0;
            this.renderLaserFrame();
        });
    }

    renderLaserFrame() {
        const context = this.laserContext;
        if (!context || !this.elements.laserOverlay) {
            return;
        }
        const width = Math.max(1, Number(window.innerWidth) || 1);
        const height = Math.max(1, Number(window.innerHeight) || 1);
        context.clearRect(0, 0, width, height);
        if (!this.isLaserActive) {
            return;
        }

        const now = Date.now();
        const reducedMotion = this.prefersReducedMotion();
        if (!reducedMotion) {
            this.laserPoints = this.laserPoints.filter((point) => now - point.time <= this.laserTrailLifetime);
            context.save();
            context.lineCap = 'round';
            context.lineJoin = 'round';
            context.lineWidth = 5;
            context.strokeStyle = '#e31b23';
            context.shadowColor = 'rgba(227, 27, 35, 0.55)';
            context.shadowBlur = 10;
            for (let index = 1; index < this.laserPoints.length; index += 1) {
                const previous = this.laserPoints[index - 1];
                const point = this.laserPoints[index];
                context.globalAlpha = Math.max(0, 1 - ((now - point.time) / this.laserTrailLifetime));
                context.beginPath();
                context.moveTo(previous.x, previous.y);
                context.lineTo(point.x, point.y);
                context.stroke();
            }
            context.restore();
        }

        if (this.currentLaserPoint) {
            context.save();
            context.globalAlpha = 1;
            context.fillStyle = '#f20d19';
            context.shadowColor = 'rgba(242, 13, 25, 0.75)';
            context.shadowBlur = 14;
            context.beginPath();
            context.arc(this.currentLaserPoint.x, this.currentLaserPoint.y, 6, 0, Math.PI * 2);
            context.fill();
            context.restore();
        }

        if (!reducedMotion && this.laserPoints.length > 0
            && typeof window.requestAnimationFrame === 'function') {
            this.scheduleLaserFrame();
        }
    }

    clearLaserTrail() {
        this.laserPointerId = null;
        this.laserPoints = [];
        this.currentLaserPoint = null;
        if (this.laserFrameId) {
            window.cancelAnimationFrame?.(this.laserFrameId);
            this.laserFrameId = 0;
        }
        this.laserContext?.clearRect?.(
            0,
            0,
            Math.max(1, Number(window.innerWidth) || 1),
            Math.max(1, Number(window.innerHeight) || 1)
        );
    }

    selectTool(tool) {
        if (!this.supportedTools.has(tool)) {
            return;
        }
        this.setLaserActive(false);
        this.board.setTool?.(tool, false);
        this.closeTransientSurfaces();
        this.updateToolState();
    }

    togglePenSettings() {
        this.setLaserActive(false);
        const shouldOpen = !this.isPenSettingsOpen();
        if (shouldOpen && this.board.drawingEngine?.currentTool !== 'pen') {
            this.board.setTool?.('pen', false);
        }
        if (shouldOpen) {
            this.setActionsOpen(false);
        }
        this.setPenSettingsOpen(shouldOpen);
        this.syncPenSettings();
        this.updateToolState();
    }

    isPenSettingsOpen() {
        return Boolean(this.elements.penSettings && !this.elements.penSettings.hidden);
    }

    setPenSettingsOpen(open) {
        if (this.elements.penSettings) {
            this.elements.penSettings.hidden = !open;
            this.elements.penSettings.classList.toggle('show', open);
            if (open) {
                this.elements.penSettings.removeAttribute('hidden');
            } else {
                this.elements.penSettings.setAttribute('hidden', '');
            }
        }
        this.elements.penSettingsBtn?.setAttribute('aria-expanded', open ? 'true' : 'false');
    }

    toggleActions() {
        const shouldOpen = !this.isActionsOpen();
        if (shouldOpen) {
            this.setPenSettingsOpen(false);
        }
        this.setActionsOpen(shouldOpen);
        if (shouldOpen) {
            this.actionButtons.find((button) => !button.disabled)?.focus?.({ preventScroll: true });
        }
    }

    isActionsOpen() {
        return Boolean(this.elements.actionsPanel && !this.elements.actionsPanel.hidden);
    }

    setActionsOpen(open) {
        if (this.elements.actionsPanel) {
            this.elements.actionsPanel.hidden = !open;
            this.elements.actionsPanel.classList.toggle('show', open);
            if (open) {
                this.elements.actionsPanel.removeAttribute('hidden');
            } else {
                this.elements.actionsPanel.setAttribute('hidden', '');
            }
        }
        this.elements.actionsBtn?.setAttribute('aria-expanded', open ? 'true' : 'false');
    }

    runClassroomAction(action) {
        this.setLaserActive(false);
        this.setActionsOpen(false);
        this.elements.actionsBtn?.focus?.({ preventScroll: true });
        if (action === 'addPage') {
            this.board.addPage?.();
            this.syncBoardState();
            return;
        }

        const sourceButtons = {
            timer: 'timer-feature-btn',
            randomPicker: 'random-picker-feature-btn',
            scoreboard: 'scoreboard-feature-btn',
            teachingTools: 'more-teaching-tools-btn'
        };
        const sourceButton = document.getElementById(sourceButtons[action]);
        sourceButton?.click?.();
    }

    toggleFullscreen() {
        this.setActionsOpen(false);
        this.board.toggleFullscreen?.();
        this.updateFullscreenState();
    }

    setColor(color) {
        if (!/^#[0-9a-f]{6}$/i.test(String(color || ''))) {
            return;
        }
        this.setLaserActive(false);
        this.board.drawingEngine?.setColor?.(color);
        this.syncBasePenColorControls(color);
        this.board.setTool?.('pen', false);
        this.syncPenSettings();
        this.updateToolState();
    }

    syncBasePenColorControls(color) {
        const normalizedColor = String(color).toUpperCase();
        let matchedPreset = false;
        document.querySelectorAll?.('.color-btn[data-color]')?.forEach((button) => {
            const active = String(button.dataset.color || '').toUpperCase() === normalizedColor;
            button.classList.toggle('active', active);
            matchedPreset ||= active;
        });
        ['custom-color-picker', 'shape-custom-color-picker'].forEach((id) => {
            const picker = document.getElementById(id);
            if (picker) {
                picker.value = color;
            }
        });
        [
            'label[for="custom-color-picker"]',
            'label[for="shape-custom-color-picker"]'
        ].forEach((selector) => {
            document.querySelector?.(selector)?.classList.toggle('active', !matchedPreset);
        });
        window.i18n?.syncGenericColorControls?.();
    }

    setPenSize(event) {
        const rawValue = Number.parseInt(event?.currentTarget?.value, 10);
        if (!Number.isFinite(rawValue)) {
            return;
        }
        const size = Math.min(50, Math.max(1, rawValue));
        this.board.drawingEngine?.setPenSize?.(size);
        this.syncBasePenSizeControls(size);
        if (this.elements.penSizeSlider) {
            this.elements.penSizeSlider.value = String(size);
        }
        if (this.elements.penSizeValue) {
            this.elements.penSizeValue.textContent = String(size);
        }
    }

    syncBasePenSizeControls(size) {
        ['pen-size-slider', 'shape-size-slider'].forEach((id) => {
            const slider = document.getElementById(id);
            if (slider) {
                slider.value = String(size);
            }
        });
        ['pen-size-value', 'shape-size-value'].forEach((id) => {
            const value = document.getElementById(id);
            if (value) {
                value.textContent = String(size);
            }
        });
        const arrowSizeSlider = document.getElementById('arrow-size-slider');
        const arrowSizeValue = document.getElementById('arrow-size-value');
        if (arrowSizeSlider && Number.parseInt(arrowSizeSlider.value, 10) < size) {
            arrowSizeSlider.value = String(size);
            if (arrowSizeValue) {
                arrowSizeValue.textContent = String(size);
            }
            this.board.shapeDrawingManager?.setArrowSize?.(size);
        }
    }

    runHistoryAction(action) {
        if (action !== 'undo' && action !== 'redo') {
            return;
        }
        const sourceButton = document.getElementById(`${action}-btn`);
        if (!sourceButton?.disabled) {
            sourceButton?.click?.();
        }
        this.updateHistoryState();
    }

    goToPreviousPage() {
        this.board.prevPage?.();
        this.syncBoardState();
    }

    goToNextPage() {
        const totalPages = this.getTotalPages();
        if (this.board.currentPage >= totalPages) {
            this.updatePageStatus();
            return;
        }
        this.board.goToPage?.(this.board.currentPage + 1);
        this.syncBoardState();
    }

    getTotalPages() {
        return Math.max(1, this.board.pages?.length || 1);
    }

    syncBoardState() {
        this.updateToolState();
        this.syncPenSettings();
        this.updateHistoryState();
        this.updatePageStatus();
        this.updateTimerDisplay();
        this.updateFullscreenState();
    }

    updateToolState() {
        const currentTool = this.board.drawingEngine?.currentTool || 'pen';
        this.toolButtons.forEach((button) => {
            const active = !this.isLaserActive && button.dataset.classroomTool === currentTool;
            button.classList.toggle('active', active);
            button.setAttribute('aria-pressed', active ? 'true' : 'false');
        });
        this.elements.laserBtn?.classList.toggle('active', this.isLaserActive);
        this.elements.laserBtn?.setAttribute('aria-pressed', this.isLaserActive ? 'true' : 'false');
    }

    syncPenSettings() {
        const drawingEngine = this.board.drawingEngine;
        const currentColor = String(drawingEngine?.currentColor || '#000000').toUpperCase();
        const penSize = Math.min(50, Math.max(1, Number.parseInt(drawingEngine?.penSize, 10) || 5));

        this.colorButtons.forEach((button) => {
            const active = String(button.dataset.classroomColor || '').toUpperCase() === currentColor;
            button.classList.toggle('active', active);
            button.setAttribute('aria-pressed', active ? 'true' : 'false');
        });
        this.elements.penSettingsBtn?.style?.setProperty('--classroom-current-color', currentColor);
        if (this.elements.penSizeSlider) {
            this.elements.penSizeSlider.value = String(penSize);
        }
        if (this.elements.penSizeValue) {
            this.elements.penSizeValue.textContent = String(penSize);
        }
    }

    updateHistoryState() {
        const history = this.board.historyManager;
        if (this.elements.undoBtn) {
            this.elements.undoBtn.disabled = history?.canUndo?.() === false;
        }
        if (this.elements.redoBtn) {
            this.elements.redoBtn.disabled = history?.canRedo?.() === false;
        }
    }

    updatePageStatus() {
        const currentPage = Math.max(1, Number(this.board.currentPage) || 1);
        const totalPages = this.getTotalPages();

        if (this.elements.pageStatus) {
            this.elements.pageStatus.textContent = `${currentPage} / ${totalPages}`;
        }
        if (this.elements.prevPageBtn) {
            this.elements.prevPageBtn.disabled = currentPage <= 1;
        }
        if (this.elements.nextPageBtn) {
            this.elements.nextPageBtn.disabled = currentPage >= totalPages;
        }
    }

    toggleTimer() {
        if (this.isTimerRunning) {
            this.pauseTimer();
            return;
        }
        this.startTimer();
    }

    startTimer() {
        if (this.isTimerRunning) {
            return;
        }

        this.isTimerRunning = true;
        this.runStartTimestamp = getMonotonicTimestamp();
        this.timerInterval = setInterval(() => {
            this.syncElapsedFromClock();
            this.updateTimerDisplay();
        }, 250);
        this.syncElapsedFromClock();
        this.updateTimerDisplay();
    }

    pauseTimer() {
        if (!this.isTimerRunning) {
            return;
        }

        this.accumulatedMs += Math.max(0, getMonotonicTimestamp() - this.runStartTimestamp);
        this.runStartTimestamp = 0;
        this.isTimerRunning = false;
        clearInterval(this.timerInterval);
        this.timerInterval = null;
        this.syncElapsedFromClock();
        this.updateTimerDisplay();
    }

    resetTimer() {
        this.accumulatedMs = 0;
        this.runStartTimestamp = this.isTimerRunning ? getMonotonicTimestamp() : 0;
        this.elapsedSeconds = 0;
        this.updateTimerDisplay();
    }

    syncElapsedFromClock() {
        let totalMs = this.accumulatedMs;
        if (this.isTimerRunning && this.runStartTimestamp) {
            totalMs += Math.max(0, getMonotonicTimestamp() - this.runStartTimestamp);
        }
        this.elapsedSeconds = Math.floor(totalMs / 1000);
    }

    formatElapsedTime() {
        const minutes = Math.floor(this.elapsedSeconds / 60);
        const seconds = this.elapsedSeconds % 60;
        return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
    }

    updateTimerDisplay() {
        if (this.elements.timerDisplay) {
            this.elements.timerDisplay.textContent = this.formatElapsedTime();
        }
        this.elements.timerToggleBtn?.classList.toggle('timer-running', this.isTimerRunning);
        this.updateTimerButtonLabel();
    }

    updateFullscreenState() {
        const isFullscreen = Boolean(document.fullscreenElement);
        this.elements.fullscreenBtn?.classList.toggle('is-fullscreen', isFullscreen);
        this.elements.fullscreenBtn?.setAttribute('aria-pressed', isFullscreen ? 'true' : 'false');
        this.setButtonLabel(
            this.elements.fullscreenBtn,
            isFullscreen ? 'toolbar.exitFullscreen' : 'toolbar.fullscreen',
            isFullscreen ? 'Exit fullscreen' : 'Fullscreen'
        );
    }

    getText(key, fallback) {
        const translated = window.i18n?.t?.(key);
        return translated && translated !== key ? translated : fallback;
    }

    setButtonLabel(button, key, fallback) {
        if (!button) {
            return;
        }
        const label = this.getText(key, fallback);
        button.title = label;
        button.setAttribute('aria-label', label);
    }

    setTextContent(element, key, fallback) {
        if (!element) {
            return;
        }
        const textTarget = element.querySelector?.('span:last-child');
        if (textTarget) {
            textTarget.textContent = this.getText(key, fallback);
            return;
        }
        element.textContent = this.getText(key, fallback);
    }

    emitModeChange(active) {
        if (typeof window.CustomEvent !== 'function' || typeof window.dispatchEvent !== 'function') {
            return;
        }
        window.dispatchEvent(new window.CustomEvent('classroomModeChanged', {
            detail: { active }
        }));
    }

    updateTimerButtonLabel() {
        this.setButtonLabel(
            this.elements.timerToggleBtn,
            this.isTimerRunning ? 'classroom.pauseTimer' : 'classroom.startTimer',
            this.isTimerRunning ? 'Pause stopwatch' : 'Start stopwatch'
        );
    }

    updateLocalizedLabels() {
        this.setTextContent(this.elements.modeStatus, 'classroom.modeActive', 'Teaching focus');
        const toolLabels = {
            pen: ['toolbar.pen', 'Pen'],
            eraser: ['toolbar.eraser', 'Eraser'],
            select: ['toolbar.select', 'Select'],
            pan: ['toolbar.move', 'Move']
        };
        this.toolButtons.forEach((button) => {
            const [key, fallback] = toolLabels[button.dataset.classroomTool] || ['', 'Tool'];
            this.setButtonLabel(button, key, fallback);
        });
        this.setButtonLabel(this.elements.laserBtn, 'classroom.laserPointer', 'Laser pointer');
        this.setButtonLabel(this.elements.penSettingsBtn, 'tools.pen.colorAndSize', 'Color and size');
        this.colorButtons.forEach((button) => {
            const colorName = button.dataset.colorName || 'black';
            this.setButtonLabel(button, `colors.${colorName}`, colorName);
        });
        this.setButtonLabel(this.elements.penSizeSlider, 'tools.pen.thickness', 'Pen thickness');
        this.setButtonLabel(this.elements.undoBtn, 'toolbar.undo', 'Undo');
        this.setButtonLabel(this.elements.redoBtn, 'toolbar.redo', 'Redo');
        this.setButtonLabel(this.elements.prevPageBtn, 'classroom.prevPage', 'Previous page');
        this.setButtonLabel(this.elements.nextPageBtn, 'classroom.nextPage', 'Next page');
        this.updateTimerButtonLabel();
        this.setButtonLabel(this.elements.timerResetBtn, 'classroom.resetTimer', 'Reset stopwatch');
        this.setButtonLabel(this.elements.timerDisplay, 'classroom.stopwatch', 'Stopwatch');
        this.setButtonLabel(this.elements.actionsBtn, 'classroom.actions', 'Classroom tools');
        this.elements.actionsPanel?.setAttribute('aria-label', this.getText('classroom.actions', 'Classroom tools'));
        const actionLabels = {
            addPage: ['classroom.addPage', 'New page'],
            timer: ['classroom.countdown', 'Countdown'],
            randomPicker: ['classroom.randomPicker', 'Random picker'],
            scoreboard: ['classroom.scoreboard', 'Scoreboard'],
            teachingTools: ['classroom.teachingTools', 'Teaching tools']
        };
        this.actionButtons.forEach((button) => {
            const [key, fallback] = actionLabels[button.dataset.classroomAction] || ['', 'Classroom action'];
            this.setButtonLabel(button, key, fallback);
        });
        this.updateFullscreenState();
        this.setButtonLabel(this.elements.exitBtn, 'classroom.exit', 'Exit teaching focus');
        const modeLabel = this.getText('classroom.modeActive', 'Teaching focus');
        this.elements.bar?.setAttribute('aria-label', modeLabel);
    }
}

window.AboardClassroomModeManager = ClassroomModeManager;
