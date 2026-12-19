// Extracted runtime from main.js
// Preserves legacy board instance semantics by invoking methods with board as this.

function persistBoardViewState(board, options = {}) {
        if (typeof board?.drawingEngine?.persistViewState === 'function') {
                board.drawingEngine.persistViewState(options);
                return;
        }
        window.AboardBoardHelpersRuntime?.persistViewState?.(board, options);
}

function setupCanvasZoom() {
        // Ctrl+scroll to zoom canvas towards mouse pointer
        document.addEventListener('wheel', (e) => {
            if (e.ctrlKey || e.metaKey) {
                // Horizontal-only / zero-delta wheel ticks are not a zoom
                // gesture; without this they fell into the zoom-out branch.
                // Return before preventDefault so the event stays untouched.
                if (e.deltaY === 0) {
                    return;
                }
                // Skip when the user is scrolling inside a visible modal, a form
                // field, or an editable region — otherwise the canvas hijacks
                // Ctrl+wheel in places where the browser/app needs it (e.g.
                // adjusting font size in a text box, scrolling a long modal).
                const blockingTarget = typeof e.target?.closest === 'function'
                    ? e.target.closest(
                        '.modal.show, [role="dialog"][aria-modal="true"].show, '
                        + '.time-fullscreen-modal.show, .timer-fullscreen-modal.show, '
                        + '#timer-settings-modal.show, #time-display-settings-modal.show, '
                        + 'input, textarea, select, [contenteditable="true"]'
                    )
                    : null;
                if (blockingTarget) {
                    return;
                }

                e.preventDefault();

                // Get mouse position relative to viewport
                const mouseX = e.clientX;
                const mouseY = e.clientY;
                
                // Get canvas position and dimensions
                const rect = this.canvas.getBoundingClientRect();
                
                // Calculate mouse position relative to canvas (in screen space)
                const mouseCanvasX = mouseX - rect.left;
                const mouseCanvasY = mouseY - rect.top;
                
                // Get current scale and pan
                const oldScale = this.drawingEngine.canvasScale;
                const oldPanX = this.drawingEngine.panOffset.x;
                const oldPanY = this.drawingEngine.panOffset.y;
                
                // Calculate new scale (proportional stepping)
                const delta = e.deltaY;
                let newScale;
                if (delta < 0) {
                    newScale = Math.min(oldScale * 1.1, this.MAX_CANVAS_SCALE);
                } else {
                    newScale = Math.max(oldScale / 1.1, this.MIN_CANVAS_SCALE);
                }
                
                // Calculate scale ratio
                const scaleRatio = newScale / oldScale;
                
                // Get canvas center in screen space
                const canvasCenterX = rect.width / 2;
                const canvasCenterY = rect.height / 2;
                
                // Calculate offset from canvas center to mouse (in screen space)
                const offsetX = mouseCanvasX - canvasCenterX;
                const offsetY = mouseCanvasY - canvasCenterY;
                
                // Adjust pan offset so that the point under the mouse stays in place
                // When zooming in (scaleRatio > 1), we need to pan towards the mouse
                // When zooming out (scaleRatio < 1), we need to pan away from the mouse
                // Formula: new_pan = old_pan + offset * (1 - scaleRatio)
                this.drawingEngine.panOffset.x = oldPanX + offsetX * (1 - scaleRatio);
                this.drawingEngine.panOffset.y = oldPanY + offsetY * (1 - scaleRatio);
                
                // Update scale
                this.drawingEngine.canvasScale = newScale;
                this.updateZoomUI();
                this.applyZoom(false); // Don't update config-area scale on zoom

                persistBoardViewState(this);
            }
        }, { passive: false });
    
}

window.AboardZoomRuntime = {
    setupCanvasZoom(board) {
        return setupCanvasZoom.call(board);
    }
};
