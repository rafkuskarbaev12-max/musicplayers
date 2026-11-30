import { useEffect, useRef } from 'react';

type Flake = { x: number; y: number; radius: number; speed: number; drift: number; phase: number; opacity: number };
const counts = [0, 48, 100, 175];
const speeds = [0, .62, .92, 1.6];
const alphaBuckets = 8;
const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));

export default function SnowCanvas({ intensity }: { intensity: number }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const intensityRef = useRef(intensity);
  useEffect(() => { intensityRef.current = intensity; }, [intensity]);

  useEffect(() => {
    const canvas = canvasRef.current;
    const context = canvas?.getContext('2d', { alpha: true });
    if (!canvas || !context) return;

    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
    const flakes: Flake[] = [];
    const buckets: Flake[][] = Array.from({ length: alphaBuckets }, () => []);
    const ratio = Math.min(window.devicePixelRatio || 1, 1.5);
    let width = 0;
    let height = 0;
    let frame = 0;
    let previousFrame = 0;
    let elapsed = 0;
    let visible = intensityRef.current > 0 ? 1 : 0;
    let lastActiveMode = intensityRef.current > 0 ? intensityRef.current : 0;
    let running = !document.hidden;

    const resize = () => {
      const bounds = canvas.getBoundingClientRect();
      const nextWidth = bounds.width;
      const nextHeight = bounds.height;
      const scaleX = width > 0 ? nextWidth / width : 1;
      const scaleY = height > 0 ? nextHeight / height : 1;
      width = nextWidth;
      height = nextHeight;
      canvas.width = Math.round(width * ratio);
      canvas.height = Math.round(height * ratio);
      context.setTransform(ratio, 0, 0, ratio, 0, 0);

      if (!flakes.length && width > 0 && height > 0) {
        for (let index = 0; index < counts[3]; index += 1) {
          flakes.push({
            x: Math.random() * width,
            y: Math.random() * height,
            radius: .55 + Math.random() * 1.8,
            speed: .2 + Math.random(),
            drift: .12 + Math.random() * 1.15,
            phase: Math.random() * Math.PI * 2,
            opacity: .2 + Math.random() * .43,
          });
        }
      } else {
        for (const flake of flakes) {
          flake.x *= scaleX;
          flake.y *= scaleY;
        }
      }
    };

    const draw = (delta: number) => {
      const mode = clamp(intensityRef.current, 0, 3);
      const targetVisible = mode > 0 ? 1 : 0;
      visible += clamp(targetVisible - visible, -delta / 240, delta / 240);
      if (mode > 0) lastActiveMode = mode;
      elapsed += delta;
      context.clearRect(0, 0, width, height);
      if (visible <= .001 || lastActiveMode === 0) return;

      for (const bucket of buckets) bucket.length = 0;
      const drawCount = counts[lastActiveMode] ?? 0;
      const speed = (speeds[lastActiveMode] ?? 0) * (mode === 0 ? visible : 1);

      for (let index = 0; index < drawCount; index += 1) {
        const flake = flakes[index];
        flake.y += flake.speed * speed * delta;
        flake.x += Math.sin(elapsed * .0007 + flake.phase) * flake.drift * delta * .045;
        if (lastActiveMode === 3) flake.x += Math.cos(elapsed * .00038 + flake.phase) * delta * .009;

        if (flake.y > height + flake.radius) {
          flake.y = -flake.radius;
          flake.x = Math.random() * width;
        }
        if (flake.x < -4) flake.x = width + 4;
        if (flake.x > width + 4) flake.x = -4;

        const bucketIndex = Math.min(alphaBuckets - 1, Math.floor(flake.opacity * alphaBuckets));
        buckets[bucketIndex].push(flake);
      }

      // Batch particles with similar opacity so Canvas performs a handful of fills per frame.
      for (let bucketIndex = 0; bucketIndex < alphaBuckets; bucketIndex += 1) {
        const bucket = buckets[bucketIndex];
        if (!bucket.length) continue;
        context.beginPath();
        for (const flake of bucket) {
          context.moveTo(flake.x + flake.radius, flake.y);
          context.arc(flake.x, flake.y, flake.radius, 0, Math.PI * 2);
        }
        context.fillStyle = `rgba(207,226,245,${((bucketIndex + .5) / alphaBuckets) * visible})`;
        context.fill();
      }
    };

    const animate = (now: number) => {
      const delta = previousFrame ? Math.min(40, now - previousFrame) : 0;
      previousFrame = now;
      draw(delta);
      if (intensityRef.current > 0 || visible > .001) frame = requestAnimationFrame(animate);
      else { frame = 0; previousFrame = 0; }
    };

    const stop = () => {
      if (frame) cancelAnimationFrame(frame);
      frame = 0;
      previousFrame = 0;
    };
    const updateActivity = () => {
      running = !document.hidden && canvas.getBoundingClientRect().width > 0;
      if (running && !reducedMotion.matches && (intensityRef.current > 0 || visible > .001) && !frame) frame = requestAnimationFrame(animate);
      if (!running || reducedMotion.matches) stop();
    };
    const onModeChange = () => {
      if (intensityRef.current > 0) lastActiveMode = clamp(intensityRef.current, 0, 3);
      if (running && !reducedMotion.matches && (intensityRef.current > 0 || visible > .001) && !frame) frame = requestAnimationFrame(animate);
      if (reducedMotion.matches) {
        stop();
        visible = intensityRef.current > 0 ? 1 : 0;
        draw(0);
      }
    };

    const resizeObserver = new ResizeObserver(resize);
    resizeObserver.observe(canvas);
    document.addEventListener('visibilitychange', updateActivity);
    canvas.addEventListener('snow-mode-change', onModeChange);
    reducedMotion.addEventListener('change', onModeChange);
    resize();
    if (running && intensityRef.current > 0 && !reducedMotion.matches) frame = requestAnimationFrame(animate);

    return () => {
      stop();
      resizeObserver.disconnect();
      document.removeEventListener('visibilitychange', updateActivity);
      canvas.removeEventListener('snow-mode-change', onModeChange);
      reducedMotion.removeEventListener('change', onModeChange);
    };
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    canvas.dispatchEvent(new Event('snow-mode-change'));
  }, [intensity]);

  return <canvas ref={canvasRef} className="snow-canvas" aria-hidden="true"/>;
}
