import { describe, expect, it } from 'vitest'
import type { Box } from './fit'
import { buildVehicleGeometry } from './VehicleMesh'
import { CLASS, overallDims, rigScene, rigViews, vehicleModel, vehicleView } from './vehicleModels'
import { ENCLOSED, fitRig, fitVehicle, VEHICLES } from './vehicles'

const V = (id: string) => VEHICLES.find(v => v.id === id)!
const inside = (b: { x0: number; x1: number; y0: number; y1: number; z0: number; z1: number }, o: typeof b) =>
  b.x0 >= o.x0 - 1e-6 && b.x1 <= o.x1 + 1e-6 && b.y0 >= o.y0 - 1e-6 && b.y1 <= o.y1 + 1e-6 && b.z0 >= o.z0 - 1e-6 && b.z1 <= o.z1 + 1e-6

describe('vehicle models', () => {
  for (const v of [...VEHICLES, ...ENCLOSED]) {
    it(`${v.label}: cargo bounds are exactly the vehicles.ts dims, inside the model, wheels on the ground`, () => {
      const m = vehicleModel(v)
      const c = m.cargo
      expect([c.x1 - c.x0, c.y1 - c.y0, c.z1 - c.z0]).toEqual([v.l, v.w, v.h])
      expect(c.x0).toBe(0) // the packer's x = 0 wall
      expect(c.y0).toBe(-(v.wells ? (v.w - v.wells) / 2 : 0)) // pickups: the deck is between the wheel wells
      expect(inside({ ...c, z1: c.z1 }, m.bounds)).toBe(true)
      expect(m.bounds.z0).toBeCloseTo(-m.floorH, 5) // tires touch the ground
      const tires = m.parts.filter(p => p.mat === 'tire')
      expect(tires.length).toBe(/^(trailer|enc)/.test(v.id) ? 2 : 4) // trailers: one axle
      expect(tires.every(p => p.kind === 'tire')).toBe(true) // lathe: sidewalls + tread
      // alloy rims with 5-6 spokes, and a brake disc behind each
      const spokes = m.parts.filter(p => p.kind === 'beam' && p.mat === 'rim').length
      expect(spokes === tires.length * 5 || spokes === tires.length * 6).toBe(true)
      expect(m.parts.filter(p => p.mat === 'brake')).toHaveLength(tires.length)
      // the view puts the cargo floor at the model's floor height, and draws the whole model
      const view = vehicleView(v)
      expect(view.deck.h).toBe(m.floorH)
      expect(view.extent).toMatchObject({ x0: m.bounds.x0, x1: m.bounds.x1, z1: m.bounds.z1 + m.floorH })
    })
  }

  it('enclosed bodies are see-through; pickups and trailers are open', () => {
    for (const id of ['sedan', 'hatchback', 'suv', 'minivan', 'van', 'boxtruck16']) expect(vehicleModel(V(id)).enclosed, id).toBe(true)
    for (const v of ENCLOSED) expect(vehicleModel(v).enclosed, v.id).toBe(true)
    for (const id of ['pickup55', 'pickup8', 'trailer58', 'trailer612']) expect(vehicleModel(V(id)).enclosed, id).toBe(false)
  })

  it('a pickup draws its tailgate down when the load uses it', () => {
    const v = V('pickup65')
    const gate = (down: boolean) => vehicleModel(v, { tailgateDown: down }).parts.filter(p => p.kind === 'plate' && p.a[0] === v.l)
    expect(gate(true)).toHaveLength(1)
    expect(gate(false)).toHaveLength(0)
    expect(vehicleModel(v, { tailgateDown: true }).bounds.x1).toBeGreaterThanOrEqual(v.l + v.h)
  })

  it('a TV stand order renders inside the SUV cargo area (sticking forward between the seats, inside the body)', () => {
    const suv = V('suv')
    const tv: Box[] = [
      { id: '1255', title: '70-in. Black Marble TV Stand with LED Lights', l: 73, w: 24, h: 4, source: 'listing' },
      { id: '170t', title: 'DEWALT 20V Cordless Drill', l: 24, w: 18, h: 14, source: 'size-class' },
    ]
    const fit = fitVehicle(tv, suv)
    expect(fit.verdict).toBe('fits')
    const m = vehicleModel(suv)
    expect(m.front).toBe(1) // long items stick out toward the cabin (+x), not out the back
    for (const p of fit.pack.boxes) {
      const b = { x0: p.x, x1: p.x + p.l, y0: p.y, y1: p.y + p.w, z0: p.z, z1: p.z + p.h }
      expect(inside(b, { ...m.cargo, x1: m.cargo.x1 + suv.longOver }), p.id).toBe(true)
      expect(inside(b, m.bounds), p.id).toBe(true)
    }
  })

  it('merges every part into one mesh per material (few draw calls)', () => {
    for (const v of VEHICLES) {
      const meshes = buildVehicleGeometry(vehicleModel(v))
      const mats = new Set(vehicleModel(v).parts.map(p => p.mat))
      expect(meshes).toHaveLength(mats.size)
      expect(meshes.length).toBeLessThanOrEqual(12)
      for (const m of meshes) expect(m.geometry.getAttribute('position').count).toBeGreaterThan(0)
    }
  })
})

describe('rigs: vehicle + trailer + rack in one scene', () => {
  const inside = (p: { x: number; y: number; z: number; l: number; w: number; h: number }, c: { x0: number; x1: number; y0: number; y1: number; z0: number; z1: number }, slackX = 0) =>
    p.x >= c.x0 - slackX - 1e-6 && p.x + p.l <= c.x1 + slackX + 1e-6 && p.y >= c.y0 - 1e-6 && p.y + p.w <= c.y1 + 1e-6 && p.z >= c.z0 - 1e-6

  for (const vehicle of ['suv', 'pickup8'] as const) {
    it(`${vehicle} + trailer: the trailer sits behind the vehicle on the hitch, cargo spaces apart`, () => {
      const { model, place } = rigScene({ vehicle, trailer: 'enc58' })
      const [car, trailer] = model.cargos!
      expect(place.trailer).toBeDefined()
      // behind the vehicle (cars face +x, so behind = smaller x)
      if (vehicle === 'suv') expect(trailer.x1).toBeLessThan(car.x0)
      else expect(trailer.x0).toBeGreaterThan(car.x1)
      // the cargo spaces keep their sizes
      const enc = ENCLOSED.find(v => v.id === 'enc58')!
      expect([trailer.x1 - trailer.x0, trailer.y1 - trailer.y0, trailer.z1 - trailer.z0]).toEqual([enc.l, enc.w, enc.h])
      expect(model.bounds.z0).toBeCloseTo(0, 5) // everything stands on the ground
    })
  }

  it('each trip\'s boxes are drawn inside the carrier they were packed in', () => {
    const boxes = [
      { id: 'a', title: 'a', l: 24, w: 18, h: 14, source: 'size-class' as const },
      { id: 'b', title: 'b', l: 70, w: 40, h: 30, source: 'listing' as const },
      { id: 'c', title: 'trim', l: 96, w: 5, h: 3, weightLb: 10, source: 'listing' as const },
    ]
    const fit = fitRig(boxes, { vehicle: 'minivan', trailer: 'open58', roofRack: true })
    expect(fit.verdict).toBe('fits')
    const [view] = rigViews(fit)
    const cargos = view.equip.cargo!.model!.cargos!
    for (const p of view.boxes) expect(cargos.some(c => inside(p, c, 30)), p.id).toBe(true)
  })
})

describe('real-world proportions', () => {
  for (const [id, spec] of Object.entries(CLASS)) {
    it(`${id}: overall length / width / height match the class table within 1 in (${spec!.ref})`, () => {
      const v = [...VEHICLES].find(x => x.id === id)!
      const m = vehicleModel(v)
      const d = overallDims(m)
      expect(Math.abs(d.L - spec!.L), `length ${d.L.toFixed(1)}`).toBeLessThanOrEqual(1)
      expect(Math.abs(d.W - spec!.W), `width ${d.W.toFixed(1)}`).toBeLessThanOrEqual(1)
      expect(Math.abs(d.H - spec!.H), `height ${d.H.toFixed(1)}`).toBeLessThanOrEqual(1)
      // tires from the table, wheelbase between the axles
      const tires = m.parts.filter(p => p.kind === 'tire') as { x: number; r: number }[]
      for (const t of tires) expect(t.r * 2).toBeCloseTo(spec!.tire, 5)
      const xs = [...new Set(tires.map(t => Math.round(t.x * 10) / 10))].sort((a, b) => a - b)
      expect(xs).toHaveLength(2)
      expect(xs[1] - xs[0]).toBeCloseTo(spec!.wb, 5)
    })
  }

  it('trailers hitch at a real ball height (18-20 in)', () => {
    for (const vehicle of ['suv', 'pickup65', 'van'] as const) {
      const h = vehicleModel(VEHICLES.find(v => v.id === vehicle)!).hitch!
      const ballFromGround = h.z + vehicleModel(VEHICLES.find(v => v.id === vehicle)!).floorH
      expect(ballFromGround).toBeGreaterThanOrEqual(18)
      expect(ballFromGround).toBeLessThanOrEqual(20)
    }
  })
})
