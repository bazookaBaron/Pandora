import { groupOf } from '../../nav'

// One small sign per profession group: shape and colour together.
const SIGN = {
    tech: 'M5.5 4L2 8l3.5 4M10.5 4L14 8l-3.5 4', care: 'M8 2.5v11M2.5 8h11', sale: 'M2 12l4-4.5 3 2.5 5-6M10 4h4v4', biz: 'M2 5.5h12V13H2zM5.5 5.5V3h5v2.5',
    ops: 'M2.5 4.5L8 2l5.5 2.5v7L8 14l-5.5-2.5zM2.5 4.5L8 7l5.5-2.5M8 7v7', eng: 'M3 2.5V13h10.5zM6 9v1.5h1.7', serv: 'M2 3h12v8H8l-3 2.8V11H2z',
}
export const Sign = ({ field }) => {
    const g = field && field !== 'none' ? groupOf(field) : null
    return <svg className="jb-sign" style={{ color: g ? `var(--g-${g})` : 'var(--ink2)' }} viewBox="0 0 16 16" aria-hidden="true"><path d={g ? SIGN[g] : 'M8 5a3 3 0 100 6 3 3 0 000-6z'} /></svg>
}
