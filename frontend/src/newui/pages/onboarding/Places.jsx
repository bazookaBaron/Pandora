// Country, cities and remote. No city = the whole country.
import { useDeferredValue, useRef, useState } from 'react'
import { Seg, Sk } from '../../kit'
import { BIG_CITIES, cityName, COUNTRIES, countryName, has, MAX_CITIES, okCity, toggleCity } from './answers'
import { useCityList } from './data'
import { Pick, Search, Tags } from './parts'

export default function Places({ a, set }) {
    const [q, setQ] = useState('')
    const input = useRef(null)
    const find = useDeferredValue(cityName(q))
    const list = useCityList(a.country, a.field, find)
    const full = a.cities.length >= MAX_CITIES
    const named = list.data || []
    const big = BIG_CITIES[a.country].filter((c) => !has(named.map((x) => x.label), c) && c.toLowerCase().includes(find.toLowerCase()))
    const rows = [...named.map((c) => [c.label, c.count]), ...(named.length < 10 ? big.map((c) => [c, null]) : [])].slice(0, 15)
    const own = find && !list.isFetching && !has(rows.map(([c]) => c), find) && okCity(find) && !has(a.cities, find) ? find : null
    const pick = (c) => { set(toggleCity(a, c)); if (q) { setQ(''); input.current?.focus() } }
    const enter = () => { const top = rows[0]?.[0] || own; if (top && !full && !has(a.cities, top)) pick(top) }
    return (
        <>
            <div className="ob-where">
                <Seg label="Country" value={a.country} onChange={(country) => { if (country !== a.country) { set({ ...a, country, cities: [] }); setQ('') } }} options={COUNTRIES} />
                <button type="button" role="switch" aria-checked={a.remote} className="ob-switch" onClick={() => set({ ...a, remote: !a.remote })}><i aria-hidden="true" />Include remote jobs</button>
            </div>
            <Search inputRef={input} value={q} onChange={setQ} onEnter={enter} onEmptyBackspace={() => a.cities.length && pick(a.cities.at(-1))} placeholder="Find a city" aria-label="Find a city" />
            <Tags list={a.cities} label="Chosen cities" onRemove={pick} note={full ? `${MAX_CITIES} of ${MAX_CITIES}. Remove one to add another.` : ''} />
            <ul className="ob-cities" aria-label="Cities">
                {!q && <li className="is-all"><Pick on={!a.cities.length} onClick={() => set({ ...a, cities: [] })}><span>Anywhere in {countryName(a.country)}</span></Pick></li>}
                {list.isPending && list.fetchStatus !== 'paused' ? [0, 1, 2, 3, 4, 5].map((i) => <li key={i} className="ob-wait" aria-hidden="true"><Sk w="60%" /></li>)
                    : rows.map(([c, n]) => <li key={c}><Pick on={has(a.cities, c)} off={full} onClick={() => pick(c)}><span>{c}</span>{n !== null && <em className="num">{n.toLocaleString('en-IN')}<span className="vh"> jobs</span></em>}</Pick></li>)}
                {own && <li className="is-all"><Pick icon="plus" off={full} onClick={() => pick(own)}><span>Add “{own}”</span>{list.data && <em>No jobs there now</em>}</Pick></li>}
            </ul>
        </>
    )
}
