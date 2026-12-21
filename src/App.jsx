import { useEffect, useRef } from 'react'
import './App.css'

// ===== 遊戲常數 =====
const GRID = 10                 // 10x10 農地
const TILE_W = 96               // 等角 tile 寬（世界座標）
const TILE_H = 48               // 等角 tile 高
const GROW_TIME = 20000         // 未澆水成熟時間 20 秒
const WATER_SPEED = 1 / 0.55    // 澆水後生长速度倍率（約 11 秒成熟）
const SAVE_KEY = 'happyfarm_glimmer15_save'

const CROPS = {
  carrot:  { name: '胡蘿蔔', cost: 10, sell: 25,  color: '#ff8c42', leaf: '#3fa34d' },
  potato:  { name: '馬鈴薯', cost: 20, sell: 55,  color: '#c9a066', leaf: '#4caf50' },
  pumpkin: { name: '南瓜',   cost: 35, sell: 95,  color: '#e8871e', leaf: '#2e7d32' },
}
const TOOLS = [
  { id: 'hoe',     label: '鋤頭' },
  { id: 'seed',    label: '種子' },
  { id: 'water',   label: '澆水' },
  { id: 'harvest', label: '採收' },
]

function makeTiles() {
  const tiles = []
  for (let r = 0; r < GRID; r++)
    for (let c = 0; c < GRID; c++)
      tiles.push({ tilled: false, crop: null }) // crop: {type, progress, watered}
  return tiles
}

function defaultState() {
  return {
    coins: 50,
    seeds: { carrot: 3, potato: 0, pumpkin: 0 },
    tiles: makeTiles(),
    tool: 'hoe',
    seed: 'carrot',
  }
}

// localStorage 安全讀寫（被擋住也不當掉）
function loadSave() {
  try {
    const raw = localStorage.getItem(SAVE_KEY)
    if (!raw) return null
    const s = JSON.parse(raw)
    if (!s || !Array.isArray(s.tiles) || s.tiles.length !== GRID * GRID) return null
    return s
  } catch (e) {
    console.warn('存檔讀取失敗，改用新遊戲', e)
    return null
  }
}
function writeSave(state) {
  try {
    localStorage.setItem(SAVE_KEY, JSON.stringify({
      coins: state.coins,
      seeds: state.seeds,
      tool: state.tool,
      seed: state.seed,
      tiles: state.tiles,
    }))
  } catch (e) {
    console.warn('存檔失敗（瀏覽器可能封鎖 localStorage），遊戲繼續', e)
  }
}

export default function App() {
  const canvasRef = useRef(null)

  useEffect(() => {
    const canvas = canvasRef.current
    const ctx = canvas.getContext('2d')

    // ===== 遊戲狀態（非 React，避免頻繁重渲染）=====
    const g = {
      state: loadSave() || defaultState(),
      zoom: 1,
      panX: 0,
      panY: 0,
      dragging: false,
      dragMoved: false,
      lastMX: 0, lastMY: 0,
      shopOpen: false,
      toast: null, // {text, until}
      hover: null, // {r,c}
      time: performance.now(),
    }
    writeSave(g.state)

    function showToast(text) {
      g.toast = { text, until: performance.now() + 2000 }
    }

    // ===== 座標轉換 =====
    function worldOf(c, r) {
      return { x: (c - r) * TILE_W / 2, y: (c + r) * TILE_H / 2 }
    }
    function screenOf(c, r) {
      const w = worldOf(c, r)
      return {
        x: w.x * g.zoom + g.panX + canvas.width / (2 * window.devicePixelRatio),
        y: w.y * g.zoom + g.panY + 80,
      }
    }
    function tileAt(mx, my) {
      const wx = (mx - g.panX - canvas.width / (2 * window.devicePixelRatio)) / g.zoom
      const wy = (my - g.panY - 80) / g.zoom
      const c = (wx / (TILE_W / 2) + wy / (TILE_H / 2)) / 2
      const r = (wy / (TILE_H / 2) - wx / (TILE_W / 2)) / 2
      const cr = Math.round(r), cc = Math.round(c)
      if (cr < 0 || cr >= GRID || cc < 0 || cc >= GRID) return null
      return { r: cr, c: cc }
    }

    // ===== UI 按鈕（全部 canvas 繪製）=====
    function layout() {
      const W = canvas.width / window.devicePixelRatio
      const H = canvas.height / window.devicePixelRatio
      const bw = 84, bh = 44, gap = 10
      const total = TOOLS.length * bw + 3 * gap
      const x0 = W / 2 - total / 2
      const y0 = H - bh - 16
      const toolRects = TOOLS.map((t, i) => ({ id: t.id, x: x0 + i * (bw + gap), y: y0, w: bw, h: bh, label: t.label }))
      const shopRect = { id: 'shop', x: W - 110, y: 14, w: 96, h: 40 }
      const seedRect = { id: 'seedsel', x: x0 + total + 14, y: y0, w: 130, h: bh }
      const panel = { x: W - 260, y: 64, w: 240, h: 210 }
      const buyRects = Object.keys(CROPS).map((k, i) => ({ id: 'buy_' + k, x: panel.x + 12, y: panel.y + 40 + i * 54, w: panel.w - 24, h: 44 }))
      return { toolRects, shopRect, seedRect, panel, buyRects }
    }
    function hit(rects, mx, my) {
      for (const b of rects)
        if (mx >= b.x && mx <= b.x + b.w && my >= b.y && my <= b.y + b.h) return b
      return null
    }

    // ===== 遊戲邏輯 =====
    function useTool(tilePos) {
      if (!tilePos) return
      const { r, c } = tilePos
      const tile = g.state.tiles[r * GRID + c]
      const tool = g.state.tool
      if (tool === 'hoe') {
        if (tile.crop) { showToast('這格有作物，不能翻土'); return }
        tile.tilled = !tile.tilled
      } else if (tool === 'seed') {
        if (!tile.tilled) { showToast('先用鋤頭翻土才能播種'); return }
        if (tile.crop) { showToast('已經有作物了'); return }
        if ((g.state.seeds[g.state.seed] || 0) <= 0) { showToast('沒有種子，到商店買吧'); return }
        g.state.seeds[g.state.seed]--
        tile.crop = { type: g.state.seed, progress: 0, watered: false }
      } else if (tool === 'water') {
        if (!tile.crop) { showToast('這格沒有作物'); return }
        if (tile.crop.watered) { showToast('已經澆過水了'); return }
        tile.crop.watered = true
      } else if (tool === 'harvest') {
        if (!tile.crop) { showToast('這格沒有作物'); return }
        if (tile.crop.progress < GROW_TIME) { showToast('還沒成熟'); return }
        const info = CROPS[tile.crop.type]
        g.state.coins += info.sell
        tile.crop = null
        showToast('收成 ' + info.name + ' +' + info.sell + ' 金幣')
      }
      writeSave(g.state)
    }

    function buySeed(key) {
      const info = CROPS[key]
      if (g.state.coins < info.cost) { showToast('金幣不夠'); return }
      g.state.coins -= info.cost
      g.state.seeds[key] = (g.state.seeds[key] || 0) + 1
      showToast('買入 ' + info.name + ' 種子 x1')
      writeSave(g.state)
    }

    // ===== 繪圖 =====
    function drawDiamond(x, y, w, h, fill, stroke) {
      ctx.beginPath()
      ctx.moveTo(x, y - h / 2)
      ctx.lineTo(x + w / 2, y)
      ctx.lineTo(x, y + h / 2)
      ctx.lineTo(x - w / 2, y)
      ctx.closePath()
      ctx.fillStyle = fill
      ctx.fill()
      if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = 1; ctx.stroke() }
    }

    function drawCrop(x, y, crop) {
      const info = CROPS[crop.type]
      const p = Math.min(1, crop.progress / GROW_TIME)
      const mature = crop.progress >= GROW_TIME
      // 莖
      const h = 6 + p * 22
      ctx.strokeStyle = info.leaf
      ctx.lineWidth = 3
      ctx.beginPath()
      ctx.moveTo(x, y + 4)
      ctx.lineTo(x, y + 4 - h)
      ctx.stroke()
      // 葉
      if (p > 0.3) {
        ctx.beginPath()
        ctx.ellipse(x - 5, y + 2 - h * 0.6, 5, 2.5, -0.6, 0, Math.PI * 2)
        ctx.fillStyle = info.leaf
        ctx.fill()
      }
      // 果實 / 成熟標記
      if (mature) {
        ctx.beginPath()
        ctx.arc(x, y - h - 2, 7, 0, Math.PI * 2)
        ctx.fillStyle = info.color
        ctx.fill()
        ctx.strokeStyle = 'rgba(255,255,255,.8)'
        ctx.lineWidth = 1.5
        ctx.stroke()
      } else if (p > 0.6) {
        ctx.beginPath()
        ctx.arc(x, y - h - 1, 3.5, 0, Math.PI * 2)
        ctx.fillStyle = info.color
        ctx.fill()
      }
    }

    function drawButton(b, label, active, sub) {
      ctx.fillStyle = active ? '#ffd54f' : 'rgba(30,40,50,.85)'
      ctx.strokeStyle = active ? '#fff' : 'rgba(255,255,255,.35)'
      ctx.lineWidth = active ? 2 : 1
      const r = 8
      ctx.beginPath()
      ctx.roundRect(b.x, b.y, b.w, b.h, r)
      ctx.fill()
      ctx.stroke()
      ctx.fillStyle = active ? '#333' : '#fff'
      ctx.font = '15px sans-serif'
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      ctx.fillText(label, b.x + b.w / 2, b.y + b.h / 2 - (sub ? 7 : 0))
      if (sub) {
        ctx.font = '11px sans-serif'
        ctx.fillText(sub, b.x + b.w / 2, b.y + b.h / 2 + 10)
      }
    }

    function render(now) {
      const dpr = window.devicePixelRatio || 1
      const W = canvas.width / dpr, H = canvas.height / dpr
      const dt = now - g.time
      g.time = now

      // 生長更新
      for (const tile of g.state.tiles) {
        if (tile.crop && tile.crop.progress < GROW_TIME) {
          tile.crop.progress += dt * (tile.crop.watered ? WATER_SPEED : 1)
        }
      }

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      // 海洋背景
      const grad = ctx.createLinearGradient(0, 0, 0, H)
      grad.addColorStop(0, '#7ec8e3')
      grad.addColorStop(1, '#3e8fb0')
      ctx.fillStyle = grad
      ctx.fillRect(0, 0, W, H)

      // 島嶼底座（大菱形 + 側面）
      const pad = 1.6
      const corners = [
        worldOf(-pad, -pad), worldOf(GRID - 1 + pad, -pad),
        worldOf(GRID - 1 + pad, GRID - 1 + pad), worldOf(-pad, GRID - 1 + pad),
      ].map(w => ({ x: w.x * g.zoom + g.panX + W / 2, y: w.y * g.zoom + g.panY + 80 }))
      const depth = 26 * g.zoom
      ctx.beginPath()
      ctx.moveTo(corners[3].x, corners[3].y)
      ctx.lineTo(corners[2].x, corners[2].y)
      ctx.lineTo(corners[1].x, corners[1].y)
      ctx.lineTo(corners[1].x, corners[1].y + depth)
      ctx.lineTo(corners[2].x, corners[2].y + depth)
      ctx.lineTo(corners[3].x, corners[3].y + depth)
      ctx.closePath()
      ctx.fillStyle = '#8d6e63'
      ctx.fill()
      ctx.beginPath()
      corners.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)))
      ctx.closePath()
      ctx.fillStyle = '#7cb26b'
      ctx.fill()

      // 農地格子
      const tw = TILE_W * g.zoom, th = TILE_H * g.zoom
      for (let r = 0; r < GRID; r++) {
        for (let c = 0; c < GRID; c++) {
          const tile = g.state.tiles[r * GRID + c]
          const p = screenOf(c, r)
          const hovered = g.hover && g.hover.r === r && g.hover.c === c
          let fill = '#9ccc65'
          if (tile.tilled) fill = tile.crop && tile.crop.watered ? '#5d4037' : '#795548'
          if (hovered) fill = tile.tilled ? '#8d6e63' : '#aed581'
          drawDiamond(p.x, p.y, tw, th, fill, 'rgba(0,0,0,.15)')
          if (tile.crop) drawCrop(p.x, p.y, tile.crop)
        }
      }

      // ===== UI =====
      const L = layout()
      // 金幣列
      ctx.fillStyle = 'rgba(30,40,50,.85)'
      ctx.beginPath()
      ctx.roundRect(14, 14, 170, 40, 8)
      ctx.fill()
      ctx.fillStyle = '#ffd54f'
      ctx.font = 'bold 18px sans-serif'
      ctx.textAlign = 'left'
      ctx.textBaseline = 'middle'
      ctx.fillText('● ' + g.state.coins + ' 金幣', 28, 35)

      // 工具列
      for (const b of L.toolRects)
        drawButton(b, b.label, g.state.tool === b.id)
      // 種子選擇
      drawButton(L.seedRect, '種子:' + CROPS[g.state.seed].name + ' x' + (g.state.seeds[g.state.seed] || 0), false)
      // 商店按鈕
      drawButton(L.shopRect, '商店', g.shopOpen)

      // 商店面板
      if (g.shopOpen) {
        ctx.fillStyle = 'rgba(20,28,36,.92)'
        ctx.beginPath()
        ctx.roundRect(L.panel.x, L.panel.y, L.panel.w, L.panel.h, 10)
        ctx.fill()
        ctx.strokeStyle = 'rgba(255,255,255,.3)'
        ctx.stroke()
        ctx.fillStyle = '#fff'
        ctx.font = 'bold 16px sans-serif'
        ctx.textAlign = 'left'
        ctx.fillText('種子商店', L.panel.x + 12, L.panel.y + 22)
        for (const b of L.buyRects) {
          const key = b.id.slice(4)
          const info = CROPS[key]
          ctx.fillStyle = 'rgba(255,255,255,.08)'
          ctx.beginPath()
          ctx.roundRect(b.x, b.y, b.w, b.h, 8)
          ctx.fill()
          ctx.fillStyle = info.color
          ctx.beginPath()
          ctx.arc(b.x + 20, b.y + b.h / 2, 8, 0, Math.PI * 2)
          ctx.fill()
          ctx.fillStyle = '#fff'
          ctx.font = '14px sans-serif'
          ctx.textAlign = 'left'
          ctx.fillText(info.name + '  ' + info.cost + ' 金幣（售 ' + info.sell + '）', b.x + 36, b.y + b.h / 2 - 8)
          ctx.font = '12px sans-serif'
          ctx.fillStyle = '#aaa'
          ctx.fillText('持有 ' + (g.state.seeds[key] || 0) + '，點擊購買', b.x + 36, b.y + b.h / 2 + 10)
        }
      }

      // toast
      if (g.toast && now < g.toast.until) {
        ctx.fillStyle = 'rgba(0,0,0,.7)'
        ctx.font = '14px sans-serif'
        ctx.textAlign = 'center'
        const tw2 = ctx.measureText(g.toast.text).width
        ctx.beginPath()
        ctx.roundRect(W / 2 - tw2 / 2 - 14, 70, tw2 + 28, 32, 8)
        ctx.fill()
        ctx.fillStyle = '#fff'
        ctx.fillText(g.toast.text, W / 2, 86)
      } else if (g.toast) g.toast = null

      // 說明
      ctx.fillStyle = 'rgba(255,255,255,.75)'
      ctx.font = '12px sans-serif'
      ctx.textAlign = 'left'
      ctx.fillText('拖曳=平移　滾輪=縮放　點擊格子=使用工具', 14, H - 8)

      rafId = requestAnimationFrame(render)
    }

    // ===== 事件 =====
    function resize() {
      const dpr = window.devicePixelRatio || 1
      canvas.width = canvas.clientWidth * dpr
      canvas.height = canvas.clientHeight * dpr
    }
    function pos(e) {
      const rect = canvas.getBoundingClientRect()
      return { x: e.clientX - rect.left, y: e.clientY - rect.top }
    }
    function onDown(e) {
      const p = pos(e)
      g.dragging = true
      g.dragMoved = false
      g.lastMX = p.x; g.lastMY = p.y
    }
    function onMove(e) {
      const p = pos(e)
      g.hover = tileAt(p.x, p.y)
      if (!g.dragging) return
      const dx = p.x - g.lastMX, dy = p.y - g.lastMY
      if (Math.abs(dx) + Math.abs(dy) > 2) g.dragMoved = true
      g.panX += dx; g.panY += dy
      g.lastMX = p.x; g.lastMY = p.y
    }
    function onUp(e) {
      const p = pos(e)
      const wasDrag = g.dragMoved
      g.dragging = false
      if (wasDrag) return
      const L = layout()
      if (g.shopOpen) {
        const b = hit(L.buyRects, p.x, p.y)
        if (b) { buySeed(b.id.slice(4)); return }
        if (hit([L.shopRect], p.x, p.y)) { g.shopOpen = false; return }
      }
      const tb = hit(L.toolRects, p.x, p.y)
      if (tb) { g.state.tool = tb.id; writeSave(g.state); return }
      if (hit([L.seedRect], p.x, p.y)) {
        const keys = Object.keys(CROPS)
        const i = keys.indexOf(g.state.seed)
        g.state.seed = keys[(i + 1) % keys.length]
        writeSave(g.state)
        return
      }
      if (hit([L.shopRect], p.x, p.y)) { g.shopOpen = !g.shopOpen; return }
      useTool(tileAt(p.x, p.y))
    }
    function onWheel(e) {
      e.preventDefault()
      const p = pos(e)
      const old = g.zoom
      const z = Math.min(2.5, Math.max(0.4, old * (e.deltaY < 0 ? 1.12 : 1 / 1.12)))
      // 以滑鼠為縮放中心
      g.panX = p.x - (p.x - g.panX) * (z / old)
      g.panY = p.y - (p.y - g.panY) * (z / old)
      g.zoom = z
    }

    resize()
    window.addEventListener('resize', resize)
    canvas.addEventListener('mousedown', onDown)
    window.addEventListener('mousemove', onMove)
    window.addEventListener('mouseup', onUp)
    canvas.addEventListener('wheel', onWheel, { passive: false })

    let rafId = requestAnimationFrame(render)
    return () => {
      cancelAnimationFrame(rafId)
      window.removeEventListener('resize', resize)
      window.removeEventListener('mousemove', onMove)
      window.removeEventListener('mouseup', onUp)
      canvas.removeEventListener('mousedown', onDown)
      canvas.removeEventListener('wheel', onWheel)
    }
  }, [])

  return <canvas ref={canvasRef} className="game-canvas" />
}