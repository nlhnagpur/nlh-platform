// Which courses can go on a certificate, and in what order: completed ones only,
// grouped by course, earliest level first.
export function certSort(a, b) {
  const course = function (e) { return (e.skus && e.skus.courses && e.skus.courses.group_name) || '' }
  const level = function (e) { return (e.skus && e.skus.level_name) || '' }
  const done = function (e) { return String(e.completed_at || '').slice(0, 10) }
  return course(a).localeCompare(course(b)) ||
    done(a).localeCompare(done(b)) ||
    level(a).localeCompare(level(b), 'en', { numeric: true })
}

export function certCourses(enrollments) {
  return (enrollments || []).filter(function (e) { return !!e.completed_at }).slice().sort(certSort)
}
