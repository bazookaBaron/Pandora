import { Minus, Plus } from 'lucide-react'
import './amountSlider.css'

/** How many applications: slider with − / + for single steps. `value` is always min..max. */
export default function AmountSlider({ value, onChange, min = 1, max = 100, disabled = false, label = 'Applications', children }) {
    const set = (n) => onChange(Math.min(max, Math.max(min, Math.round(n))))
    return (
        <div className="amt">
            <div className="amt-top">
                <button type="button" className="amt-step" aria-label="One fewer" onClick={() => set(value - 1)} disabled={disabled || value <= min}><Minus size={18} aria-hidden="true" /></button>
                <p className="amt-now" aria-hidden="true"><b>{value}</b><span>{value === 1 ? 'application' : 'applications'}</span></p>
                <button type="button" className="amt-step" aria-label="One more" onClick={() => set(value + 1)} disabled={disabled || value >= max}><Plus size={18} aria-hidden="true" /></button>
            </div>
            <input className="amt-range" type="range" min={min} max={max} step={1} value={value} disabled={disabled} aria-label={label}
                aria-valuetext={`${value} ${value === 1 ? 'application' : 'applications'}`} style={{ '--at': `${((value - min) / Math.max(1, max - min)) * 100}%` }}
                onChange={(e) => set(Number(e.target.value))} />
            <div className="amt-ends" aria-hidden="true"><span>{min}</span><span>{max} a day at most</span></div>
            {children}
        </div>
    )
}
