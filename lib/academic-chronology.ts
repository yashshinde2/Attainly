export interface SemesterChronologyTarget {
  currentSemester?: number | null
  academicStatus?: string | null
}

/**
 * Computes the highest semester number that may be recorded as completed.
 * Returns `null` when no upper bound applies beyond schema limits (1-12),
 * such as graduated/alumni students or profiles without `currentSemester`.
 */
export function getMaxCompletedSemester(student?: SemesterChronologyTarget | null): number | null {
  if (!student) return null
  if (student.academicStatus === 'GRADUATED' || student.academicStatus === 'ALUMNI') {
    return student.currentSemester ?? 12
  }
  if (student.currentSemester == null) return null
  return Math.max(0, student.currentSemester - 1)
}

/**
 * Rejects future or uncompleted current semester records (`semesterNumber >= currentSemester`)
 * for non-graduated students, while preserving historical corrections, lateral entry,
 * and post-graduation records.
 */
export function validateCompletedSemesterChronology(
  semesterNumber: number,
  student?: SemesterChronologyTarget | null,
): string | null {
  if (!student || student.currentSemester == null) return null
  if (student.academicStatus === 'GRADUATED' || student.academicStatus === 'ALUMNI') {
    return null
  }
  if (semesterNumber >= student.currentSemester) {
    return `Semester ${semesterNumber} cannot be recorded as completed while student is in Semester ${student.currentSemester}.`
  }
  return null
}
