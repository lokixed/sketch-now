export function createCanvasRenderer(canvas, onResize) {
  const context = canvas.getContext('2d', { alpha: false });
  let width = 0;
  let height = 0;
  let pixelRatio = 1;
  let lastStrokes = [];
  let backgroundColor = '#ffffff';

  function paint(strokes) {
    if (!width || !height) return;
    context.save();
    context.fillStyle = backgroundColor;
    context.fillRect(0, 0, width, height);
    context.restore();
    for (const stroke of strokes) drawStroke(stroke);
  }

  function resize() {
    const rect = canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return;

    width = rect.width;
    height = rect.height;
    pixelRatio = Math.min(window.devicePixelRatio || 1, 2);

    const backingWidth = Math.round(width * pixelRatio);
    const backingHeight = Math.round(height * pixelRatio);
    if (canvas.width !== backingWidth || canvas.height !== backingHeight) {
      canvas.width = backingWidth;
      canvas.height = backingHeight;
    }

    context.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
    paint(lastStrokes);
    onResize?.();
  }

  function drawStroke(stroke) {
    if (!stroke?.points?.length) return;
    const minSide = Math.min(width, height);
    const lineWidth = Math.max(1, stroke.size * minSide);
    const points = stroke.points;

    context.save();
    const color = stroke.tool === 'eraser' ? backgroundColor : stroke.color;
    context.strokeStyle = color;
    context.fillStyle = color;
    context.lineWidth = lineWidth;
    context.lineCap = 'round';
    context.lineJoin = 'round';

    const firstX = points[0][0] * width;
    const firstY = points[0][1] * height;

    if (points.length === 1) {
      context.beginPath();
      context.arc(firstX, firstY, lineWidth / 2, 0, Math.PI * 2);
      context.fill();
    } else {
      context.beginPath();
      context.moveTo(firstX, firstY);
      for (let index = 1; index < points.length; index += 1) {
        context.lineTo(points[index][0] * width, points[index][1] * height);
      }
      context.stroke();
    }
    context.restore();
  }

  function render(strokes = []) {
    lastStrokes = strokes;
    if (!width || !height) resize();
    paint(lastStrokes);
  }

  function getNormalizedPoint(event) {
    const rect = canvas.getBoundingClientRect();
    return [
      Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width)),
      Math.min(1, Math.max(0, (event.clientY - rect.top) / rect.height))
    ];
  }

  function getNormalizedBrushSize(pixels) {
    const rect = canvas.getBoundingClientRect();
    return pixels / Math.max(1, Math.min(rect.width, rect.height));
  }

  const observer = new ResizeObserver(resize);
  observer.observe(canvas);
  window.addEventListener('resize', resize);
  resize();

  return {
    render,
    setBackground(color) {
      backgroundColor = color;
      paint(lastStrokes);
    },
    getNormalizedPoint,
    getNormalizedBrushSize,
    exportPng() {
      return new Promise((resolve, reject) => {
        canvas.toBlob((blob) => {
          if (blob) resolve(blob);
          else reject(new Error('The canvas could not be exported.'));
        }, 'image/png');
      });
    },
    dispose() {
      observer.disconnect();
      window.removeEventListener('resize', resize);
    }
  };
}
