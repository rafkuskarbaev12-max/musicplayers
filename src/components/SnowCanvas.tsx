import { useEffect, useRef } from 'react';

type Flake = { x: number; y: number; r: number; v: number; drift: number; phase: number; alpha: number };
export default function SnowCanvas({ intensity, playing }: { intensity: number; playing: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current; const ctx = canvas?.getContext('2d'); if (!canvas || !ctx) return;
    let raf = 0; let width = 0; let height = 0; let flakes: Flake[] = [];
    const resize = () => { const ratio = Math.min(window.devicePixelRatio || 1, 2); width = canvas.clientWidth; height = canvas.clientHeight; canvas.width = width * ratio; canvas.height = height * ratio; ctx.setTransform(ratio, 0, 0, ratio, 0, 0); const count = [0, 90, 170, 245][intensity] ?? 170; flakes = Array.from({ length: count }, () => ({ x: Math.random() * width, y: Math.random() * height, r: .7 + Math.random() * 2.1, v: .25 + Math.random() * 1.1, drift: .2 + Math.random() * .8, phase: Math.random() * 6, alpha: .18 + Math.random() * .58 })); };
    let tick = 0; const draw = () => { ctx.clearRect(0, 0, width, height); tick += playing ? 1.4 : 1; for (const f of flakes) { f.y += f.v * (playing ? 1.32 : 1); f.x += Math.sin(tick * .012 + f.phase) * f.drift; if (f.y > height + 4) { f.y = -4; f.x = Math.random() * width; } if (f.x > width + 4) f.x = -4; if (f.x < -4) f.x = width + 4; ctx.beginPath(); ctx.fillStyle = `rgba(224,239,255,${f.alpha})`; ctx.shadowBlur = f.r > 2 ? 7 : 0; ctx.shadowColor = '#b6d8ff'; ctx.arc(f.x, f.y, f.r, 0, Math.PI * 2); ctx.fill(); } raf = requestAnimationFrame(draw); };
    resize(); window.addEventListener('resize', resize); raf = requestAnimationFrame(draw); return () => { cancelAnimationFrame(raf); window.removeEventListener('resize', resize); };
  }, [intensity, playing]);
  return <canvas className="snow-canvas" ref={ref} aria-hidden="true" />;
}
