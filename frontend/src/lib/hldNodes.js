// Ids and callbacks of the nodes in a system design drawing.

const num = (id) => { const m = /^n(\d+)$/.exec(String(id)); return m ? Number(m[1]) : 0 }

/** The next free node id. Counted from the nodes on the canvas, so it can never repeat a saved one. */
export function nextNodeId(nodes) {
    return `n${Math.max(100, ...(nodes || []).map((n) => num(n?.id))) + 1}`
}

/**
 * Saved nodes come back from JSON without their rename/delete functions: attach them again.
 * Older drawings can hold two nodes with one id. The second gets a new id; lines stay with the first.
 */
export function restoreNodes(saved, callbacks) {
    const nodes = (Array.isArray(saved) ? saved : []).filter((n) => n && n.id != null)
    const seen = new Set()
    let all = nodes
    return nodes.map((n) => {
        let id = n.id
        if (seen.has(id)) { id = nextNodeId(all); all = [...all, { id }] }
        seen.add(id)
        return { ...n, id, data: { ...(n.data || {}), ...callbacks } }
    })
}
