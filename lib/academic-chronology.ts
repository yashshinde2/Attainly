export interface SemesterChronologyTarget {
  currentSemester?: number | null
  academicStatus?: string | null
  courseCode?: string | null
  courseName?: string | null
  admissionYear?: number | null
  graduationYear?: number | null
}

/**
 * Resolves the maximum number of semesters for a student's programme
 * (e.g. 8 for B.Tech/B.E., 4 for M.Tech/MBA/MCA, 6 for Diploma/BCA/B.Sc, 10 for B.Arch/Integrated).
 */
export function resolveProgrammeMaxSemesters(student?: SemesterChronologyTarget | null): number {
  const hint = `${student?.courseCode ?? ''} ${student?.courseName ?? ''}`.toUpperCase()
  if (/\b(B\.?TECH|BTECH|B\.?E\.?|BE)\b/.test(hint)) return 8
  if (/\b(M\.?TECH|MTECH|MBA|MCA|M\.?SC|MSC|M\.?E\.?)\b/.test(hint)) return 4
  if (/\b(DIPLOMA|BCA|B\.?SC|BSC|BBA|B\.?COM|BCOM)\b/.test(hint)) return 6
  if (/\b(B\.?ARCH|BARCH|INTEGRATED)\b/.test(hint)) return 10
  if (
    student?.admissionYear != null &&
    student?.graduationYear != null &&
    student.graduationYear > student.admissionYear
  ) {
    const derived = (student.graduationYear - student.admissionYear) * 2
    if (derived >= 2 && derived <= 12) return derived
  }
  return 12
}

/**
 * Computes the highest semester number that may be recorded as completed.
 */
export function getMaxCompletedSemester(student?: SemesterChronologyTarget | null): number | null {
  if (!student) return null
  const programmeMax = resolveProgrammeMaxSemesters(student)
  if (student.academicStatus === 'GRADUATED' || student.academicStatus === 'ALUMNI') {
    return student.currentSemester != null ? Math.min(student.currentSemester, programmeMax) : programmeMax
  }
  if (student.currentSemester == null) return programmeMax
  return Math.max(0, Math.min(student.currentSemester - 1, programmeMax))
}

/**
 * Rejects future/uncompleted semesters for active students and enforces programme-specific
 * semester limits for active, graduated, and alumni profiles while preserving historical corrections.
 */
export function validateCompletedSemesterChronology(
  semesterNumber: number,
  student?: SemesterChronologyTarget | null,
): string | null {
  if (!student) return null
  const programmeMax = resolveProgrammeMaxSemesters(student)
  if (semesterNumber > programmeMax) {
    return `Semester ${semesterNumber} exceeds the ${programmeMax}-semester programme limit.`
  }
  if (student.academicStatus === 'GRADUATED' || student.academicStatus === 'ALUMNI') {
    return null
  }
  if (student.currentSemester != null && semesterNumber >= student.currentSemester) {
    return `Semester ${semesterNumber} cannot be recorded as completed while student is in Semester ${student.currentSemester}.`
  }
  return null
}
