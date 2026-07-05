'use client'

import { useEffect, useRef, useState } from 'react'
import { Calendar, ChevronDown, X } from 'lucide-react'

export type DateRangePreset = {
  /** Identificador único (ex: '7d', '30d', '90d', '24h', 'custom') */
  id: string
  /** Label exibido no botão (ex: '7 dias', '30 dias', 'Personalizado') */
  label: string
  /** Duração do range (em dias). 0 = "hoje". Ignorado para 'custom'. */
  days: number
}

export type DateRange = {
  /** Início do range, em ISO yyyy-mm-dd. Inclusivo. */
  from: string
  /** Fim do range, em ISO yyyy-mm-dd. Inclusivo. */
  to: string
  /** Identificador do preset escolhido (ou 'custom' quando o usuário digita). */
  presetId: string
}

type Props = {
  /** Presets disponíveis na barra (ex: [{id:'7d',label:'7 dias',days:7}, ...]) */
  presets: DateRangePreset[]
  /** Range inicial. Se omitido, usa o primeiro preset. */
  value?: DateRange
  /** Callback quando o usuário escolhe um preset ou custom range. */
  onChange: (range: DateRange) => void
  /** Classes extras para o container raiz. */
  className?: string
  /** Label curto exibido antes dos botões (ex: 'Período'). */
  label?: string
}

const ISO = (d: Date) => d.toISOString().slice(0, 10)

/** Monta um range a partir de um preset (relativo a hoje). */
function rangeFromPreset(preset: DateRangePreset): DateRange {
  const today = new Date()
  today.setHours(0, 0, 0, 0)
  if (preset.days === 0) {
    return { from: ISO(today), to: ISO(today), presetId: preset.id }
  }
  const start = new Date(today)
  start.setDate(today.getDate() - (preset.days - 1))
  return { from: ISO(start), to: ISO(today), presetId: preset.id }
}

const formatBR = (iso: string) => {
  if (!iso) return ''
  const [y, m, d] = iso.split('-')
  return `${d}/${m}/${y}`
}

export function DateRangePicker({ presets, value, onChange, className = '', label }: Props) {
  // Estado controlado: sincroniza com `value` se vier de fora.
  const [current, setCurrent] = useState<DateRange>(
    value ?? rangeFromPreset(presets[0]),
  )
  const [open, setOpen] = useState(false)
  const [draftFrom, setDraftFrom] = useState(current.from)
  const [draftTo, setDraftTo] = useState(current.to)
  const popoverRef = useRef<HTMLDivElement>(null)

  // Mantém o estado interno em sincronia se o pai passar novo `value`.
  useEffect(() => {
    if (value) setCurrent(value)
  }, [value])

  // Click-outside fecha o popover.
  useEffect(() => {
    if (!open) return
    const handler = (e: MouseEvent) => {
      if (popoverRef.current && !popoverRef.current.contains(e.target as Node)) {
        setOpen(false)
      }
    }
    document.addEventListener('mousedown', handler)
    return () => document.removeEventListener('mousedown', handler)
  }, [open])

  // Mantém o "rascunho" do popover em sincronia com o range atual.
  useEffect(() => {
    setDraftFrom(current.from)
    setDraftTo(current.to)
  }, [current.from, current.to])

  const choosePreset = (preset: DateRangePreset) => {
    if (preset.id === 'custom') {
      setOpen(true)
      return
    }
    const next = rangeFromPreset(preset)
    setCurrent(next)
    onChange(next)
  }

  const applyCustom = () => {
    if (!draftFrom || !draftTo) return
    if (draftFrom > draftTo) {
      // inverte silenciosamente
      const tmp = draftFrom
      setDraftFrom(draftTo)
      setDraftTo(tmp)
    }
    const next: DateRange = {
      from: draftFrom > draftTo ? draftTo : draftFrom,
      to: draftFrom > draftTo ? draftFrom : draftTo,
      presetId: 'custom',
    }
    setCurrent(next)
    onChange(next)
    setOpen(false)
  }

  const clearCustom = () => {
    const next = rangeFromPreset(presets[0])
    setCurrent(next)
    setDraftFrom(next.from)
    setDraftTo(next.to)
    onChange(next)
    setOpen(false)
  }

  const activePreset = current.presetId
  const isCustom = activePreset === 'custom'

  return (
    <div className={`relative inline-block ${className}`} ref={popoverRef}>
      {label && (
        <span className="font-mono text-[10px] tracking-[0.2em] uppercase text-paper-3 mr-2">
          {label}
        </span>
      )}

      <div className="inline-flex items-center gap-1 rounded-full bg-bg p-1 border border-line">
        {presets.map((p) => {
          const active = activePreset === p.id
          return (
            <button
              key={p.id}
              type="button"
              onClick={() => choosePreset(p)}
              className={`px-3 h-7 rounded-full font-mono text-[10px] tracking-[0.18em] uppercase transition-all duration-200 ${
                active
                  ? 'bg-accent text-bg'
                  : 'text-paper-3 hover:text-paper'
              }`}
            >
              {p.label}
            </button>
          )
        })}
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          className={`px-3 h-7 rounded-full font-mono text-[10px] tracking-[0.18em] uppercase transition-all duration-200 inline-flex items-center gap-1.5 ${
            isCustom
              ? 'bg-accent text-bg'
              : 'text-paper-3 hover:text-paper'
          }`}
          aria-haspopup="dialog"
          aria-expanded={open}
        >
          <Calendar className="size-3" />
          {isCustom ? `${formatBR(current.from)} – ${formatBR(current.to)}` : 'Personalizado'}
          <ChevronDown className={`size-3 transition-transform ${open ? 'rotate-180' : ''}`} />
        </button>
      </div>

      {open && (
        <div
          role="dialog"
          aria-label="Selecionar período personalizado"
          className="absolute right-0 top-[calc(100%+8px)] z-50 w-[320px] card-elevated p-4 anim-fade-up"
        >
          <div className="flex items-center justify-between mb-3">
            <span className="label">Período personalizado</span>
            <button
              type="button"
              onClick={() => setOpen(false)}
              className="btn-icon size-6"
              aria-label="Fechar"
            >
              <X className="size-3.5" />
            </button>
          </div>

          <div className="space-y-3">
            <div>
              <label className="font-mono text-[10px] tracking-[0.2em] uppercase text-paper-3 block mb-1">
                De
              </label>
              <input
                type="date"
                value={draftFrom}
                max={draftTo || undefined}
                onChange={(e) => setDraftFrom(e.target.value)}
                className="input-base w-full"
              />
            </div>
            <div>
              <label className="font-mono text-[10px] tracking-[0.2em] uppercase text-paper-3 block mb-1">
                Até
              </label>
              <input
                type="date"
                value={draftTo}
                min={draftFrom || undefined}
                onChange={(e) => setDraftTo(e.target.value)}
                className="input-base w-full"
              />
            </div>
          </div>

          <div className="mt-4 flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={clearCustom}
              className="btn-ghost h-8 text-[11px]"
            >
              Limpar
            </button>
            <button
              type="button"
              onClick={applyCustom}
              disabled={!draftFrom || !draftTo}
              className="btn-primary h-8 text-[11px] disabled:opacity-40 disabled:cursor-not-allowed"
            >
              Aplicar
            </button>
          </div>
        </div>
      )}
    </div>
  )
}
