/**
 * Display names of companies. Some job boards give only their address part ("lowes", "jeffersonhealth"), and that was stored
 * as the name. A stored name that looks written by a person is kept as it is; the rest come from the list below or, when a
 * name is not in it, from simple safe rules. Never used as a key: links and lookups keep the slug.
 */

// Only names we are sure of. Key: the stored name in lower case without anything but letters and digits.
const KNOWN = new Map(Object.entries({
    lowes: "Lowe's", aegistherapies: 'Aegis Therapies', multicare: 'MultiCare', spectrumhealth: 'Spectrum Health', redrobin: 'Red Robin', vumc: 'Vanderbilt University Medical Center',
    hyvee: 'Hy-Vee', jeffersonhealth: 'Jefferson Health', tjx: 'TJX', essentiahealth: 'Essentia Health', cswg: 'C&S Wholesale Grocers', thermofisher: 'Thermo Fisher Scientific',
    citigroup: 'Citigroup', bjswholesaleclub: "BJ's Wholesale Club", uhaul: 'U-Haul', trinityhealth: 'Trinity Health', sbmmanagement: 'SBM Management', shakeshack: 'Shake Shack',
    calibercollision: 'Caliber Collision', tidalwaveautospa: 'Tidal Wave Auto Spa', bassproshops: 'Bass Pro Shops', adventisthealthcare: 'Adventist HealthCare', adventhealth: 'AdventHealth',
    knitwellgroup: 'KnitWell Group', sunriseseniorliving: 'Sunrise Senior Living', usbank: 'U.S. Bank', johnsonandjohnson: 'Johnson & Johnson', jj: 'Johnson & Johnson', jcrew: 'J.Crew',
    tmobile: 'T-Mobile', thomsonreuters: 'Thomson Reuters', aspendental: 'Aspen Dental', peets: "Peet's Coffee", tysonfoods: 'Tyson Foods', genuinepartscompany: 'Genuine Parts Company',
    ochsnerhealth: 'Ochsner Health', trugreen: 'TruGreen', caci: 'CACI', fifththird: 'Fifth Third Bank', fivebelow: 'Five Below', mondelez: 'Mondelez', brighthorizons: 'Bright Horizons',
    solutionhealth: 'SolutionHealth', statestreet: 'State Street', carmax: 'CarMax', brownhealth: 'Brown University Health', vrtx: 'Vertex Pharmaceuticals', massgeneralbrigham: 'Mass General Brigham',
    firststudent: 'First Student', highmarkhealth: 'Highmark Health', cookchildrens: "Cook Children's", tutorperini: 'Tutor Perini', bmo: 'BMO', aresmgmt: 'Ares Management', mbda: 'MBDA',
    daveandbusters: "Dave & Buster's", michaels: 'Michaels', carilionclinic: 'Carilion Clinic', fourseasons: 'Four Seasons', mtb: 'M&T Bank', fedex: 'FedEx', vcuhealth: 'VCU Health',
    oreillyautoparts: "O'Reilly Auto Parts", dlapiper: 'DLA Piper', paloaltonetworks: 'Palo Alto Networks', americanredcross: 'American Red Cross', mattressfirm: 'Mattress Firm',
    carters: "Carter's", smithfieldfoods: 'Smithfield Foods', circlek: 'Circle K', kiongroup: 'KION Group', claytonhomes: 'Clayton Homes', airliquide: 'Air Liquide', optioncare: 'Option Care Health',
    baystatehealth: 'Baystate Health', druryhotels: 'Drury Hotels', albanymed: 'Albany Med', dollartree: 'Dollar Tree', nationwidechildrens: "Nationwide Children's Hospital", denverhealth: 'Denver Health',
    jbhunt: 'J.B. Hunt', bakerhughes: 'Baker Hughes', levistraussandco: 'Levi Strauss & Co.', tranetechnologies: 'Trane Technologies', beigene: 'BeiGene', musc: 'MUSC',
    atriumhospitality: 'Atrium Hospitality', generalmotors: 'General Motors', bannerhealth: 'Banner Health', syneoshealth: 'Syneos Health', ppg: 'PPG', oshkoshcorporation: 'Oshkosh Corporation',
    stanfordmedicine: 'Stanford Medicine', homedepot: 'The Home Depot', newbalance: 'New Balance', jacksonlewis: 'Jackson Lewis', davita: 'DaVita', dxctechnology: 'DXC Technology',
    prismahealth: 'Prisma Health', bristolmyerssquibb: 'Bristol Myers Squibb', dickssportinggoods: "Dick's Sporting Goods", abercrombie: 'Abercrombie & Fitch', xcelenergy: 'Xcel Energy',
    cranecompany: 'Crane Company', signetjewelers: 'Signet Jewelers', owensborohealth: 'Owensboro Health', raymondjames: 'Raymond James', shrinerschildrens: "Shriners Children's", dutchbros: 'Dutch Bros',
    conagrabrands: 'Conagra Brands', panerabread: 'Panera Bread', rockwellautomation: 'Rockwell Automation', hdsupply: 'HD Supply', ingrammicro: 'Ingram Micro', regalrexnord: 'Regal Rexnord',
    kbr: 'KBR', campbellsoup: "Campbell's", blueorigin: 'Blue Origin', cvshealth: 'CVS Health', hollandhospital: 'Holland Hospital', cushmanwakefield: 'Cushman & Wakefield', jpmorgan: 'JPMorgan',
    pwc: 'PwC', ibm: 'IBM', hpe: 'HPE', kla: 'KLA', gsk: 'GSK', ing: 'ING', ukg: 'UKG', ey: 'EY', kpmg: 'KPMG', openai: 'OpenAI', paypal: 'PayPal', youtube: 'YouTube', linkedin: 'LinkedIn', github: 'GitHub',
}))
// Word ends that are safe to split off: no ordinary company word is cut in the middle by these.
const ENDS = ['healthcare', 'health', 'therapies', 'therapeutics', 'hospital', 'pharmaceuticals', 'technologies', 'technology', 'management', 'consulting', 'solutions', 'services', 'systems', 'industries', 'foundation', 'university', 'insurance', 'logistics']
const SMALL = new Set(['and', 'of', 'the', 'for', 'at', 'in'])

const word = (w, i) => {
    if (i && SMALL.has(w)) return w
    if (w.length <= 3 && /^[a-z]+$/.test(w)) return w.toUpperCase()
    return w[0].toUpperCase() + w.slice(1)
}
const split = (w) => {
    const end = ENDS.find((e) => w.endsWith(e) && w.length - e.length >= 3)
    return end ? [w.slice(0, -end.length), end] : [w]
}

/** The name to show. `name` as stored, `slug` when there is no name. */
export function companyName(name, slug = '') {
    const raw = String(name || slug || '').replace(/_/g, ' ').replace(/\s+/g, ' ').trim()
    // someone wrote it with capitals or spaces, or in another script: theirs is better than a guess
    if (!/^[a-z0-9-]+$/.test(raw)) return raw
    return KNOWN.get(raw.replace(/-/g, '')) || raw.split('-').filter(Boolean).flatMap(split).map(word).join(' ') || raw
}

const show = (r) => (typeof r?.company === 'string' ? { ...r, company: companyName(r.company, r.company_slug || '') } : r)
/** An answer of the jobs or cart routes with the names to show. The stored names stay as they are: Auto Apply and the cart compare those. */
export function showCompanies(body) {
    if (!body || typeof body !== 'object') return body
    const out = { ...body }
    for (const k of ['jobs', 'close_matches', 'items']) if (Array.isArray(out[k])) out[k] = out[k].map(show)
    for (const k of ['job', 'item']) if (out[k]) out[k] = show(out[k])
    if (Array.isArray(out.facets?.company)) out.facets = { ...out.facets, company: out.facets.company.map((o) => (o.label ? { ...o, label: companyName(o.label) } : o)) }
    if (Array.isArray(out.suggestions)) out.suggestions = out.suggestions.map((s) => (s.kind === 'company' ? { ...s, label: companyName(s.label) } : s))
    return out
}
/** Express: every JSON answer behind this goes out with the names to show. */
export function companyNames(_req, res, next) {
    const json = res.json.bind(res)
    res.json = (body) => json(showCompanies(body))
    next()
}
