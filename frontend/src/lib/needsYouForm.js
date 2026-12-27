// The "Answers needed" form when the server sends its questions again (every minute, or after a save).

export function initialAnswers(fields) {
    const out = {}
    for (const f of fields || []) out[f.id] = f.value ?? (f.suggestion != null ? String(f.suggestion) : '')
    return out
}

/** Keep what is typed for the questions that are still there; new questions start with their own value. */
export function mergeAnswers(answers, fields) {
    const out = initialAnswers(fields)
    for (const id of Object.keys(out)) if (answers && answers[id] !== undefined) out[id] = answers[id]
    return out
}

/** The screen (from 1) that shows the questions the user was on, or the first one when they are all gone. */
export function stepAfterChange(oldIds, newIds, step, perScreen) {
    const shown = (oldIds || []).slice((step - 1) * perScreen, step * perScreen)
    const id = shown.find((x) => newIds.includes(x))
    return id === undefined ? 1 : Math.floor(newIds.indexOf(id) / perScreen) + 1
}
