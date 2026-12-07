import { withAlpha } from './theme'

interface Particle {
  x: number
  y: number
  vx: number
  vy: number
  age: number
  life: number
  color: string
}

export class Particles {
  private items: Particle[] = []

  burst(x: number, y: number, width: number, color: string) {
    for (let i = 0; i < 16; i++) {
      this.items.push({
        x: x + Math.random() * width,
        y,
        vx: (Math.random() - 0.5) * 90,
        vy: -80 - Math.random() * 220,
        age: 0,
        life: 0.4 + Math.random() * 0.5,
        color,
      })
    }
  }

  draw(ctx: CanvasRenderingContext2D, dt: number) {
    this.items = this.items.filter(p => (p.age += dt) < p.life)
    for (const p of this.items) {
      p.vy += 400 * dt
      p.x += p.vx * dt
      p.y += p.vy * dt
      ctx.globalAlpha = 1 - p.age / p.life
      ctx.fillStyle = p.color
      ctx.fillRect(p.x - 1.5, p.y - 1.5, 3, 3)
    }
    ctx.globalAlpha = 1
  }
}

const BEAM_HEIGHT = 160

export function drawBeam(ctx: CanvasRenderingContext2D, x: number, width: number, top: number, hex: string) {
  const gradient = ctx.createLinearGradient(0, top, 0, top - BEAM_HEIGHT)
  gradient.addColorStop(0, withAlpha(hex, 0.5))
  gradient.addColorStop(1, withAlpha(hex, 0))
  ctx.fillStyle = gradient
  ctx.fillRect(x, top - BEAM_HEIGHT, width, BEAM_HEIGHT)
}
