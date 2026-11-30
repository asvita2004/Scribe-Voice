// One question as the API returns it (papers, exam page, answer sheet).
export function questionFromRow(r) {
  let options = null;
  if (r.options) {
    try {
      options = JSON.parse(r.options);
    } catch {
      options = null;
    }
  }
  return { id: r.id, number: r.position, text: r.text, marks: r.marks, type: r.type || 'long', options };
}
