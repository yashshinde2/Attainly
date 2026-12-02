'use client'

import { Document, Page, Text, View, StyleSheet, Image, Link } from '@react-pdf/renderer'
import { buildCanonicalResumeData, type CanonicalResumeData, type CanonicalResumeInput, type ResumeSectionKey } from '@/lib/resume-builder'
import type { StudentProfileWithDetails } from '@/lib/server/repositories/student-profile-repository'

export type StudentProfileWithRelations = StudentProfileWithDetails | null

const atsStyles = StyleSheet.create({
  page: {
    paddingTop: 34,
    paddingBottom: 34,
    paddingHorizontal: 38,
    fontFamily: 'Helvetica',
    fontSize: 9.5,
    color: '#111827',
    lineHeight: 1.38,
  },
  header: {
    borderBottomWidth: 1,
    borderBottomColor: '#111827',
    paddingBottom: 8,
    marginBottom: 10,
  },
  name: {
    fontSize: 18,
    fontFamily: 'Helvetica-Bold',
    color: '#000000',
    marginBottom: 3,
  },
  subLine: {
    fontSize: 9,
    color: '#374151',
    marginTop: 2,
  },
  linksRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 10,
    marginTop: 3,
  },
  link: {
    fontSize: 8.5,
    color: '#111827',
    textDecoration: 'underline',
  },
  section: {
    marginBottom: 9,
  },
  sectionTitle: {
    fontSize: 10,
    fontFamily: 'Helvetica-Bold',
    color: '#000000',
    textTransform: 'uppercase',
    letterSpacing: 0.6,
    borderBottomWidth: 0.75,
    borderBottomColor: '#9ca3af',
    paddingBottom: 2,
    marginBottom: 5,
  },
  itemRow: {
    marginBottom: 5,
  },
  rowBetween: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    gap: 8,
  },
  itemTitle: {
    fontFamily: 'Helvetica-Bold',
    fontSize: 9.5,
    color: '#000000',
    flexShrink: 1,
  },
  itemDate: {
    fontSize: 8.5,
    color: '#4b5563',
    flexShrink: 0,
  },
  itemSubtitle: {
    fontSize: 8.8,
    color: '#374151',
    marginTop: 1,
  },
  itemDescription: {
    fontSize: 8.5,
    color: '#374151',
    marginTop: 2,
  },
  skillsText: {
    fontSize: 9,
    color: '#111827',
    lineHeight: 1.45,
  },
})

const modernStyles = StyleSheet.create({
  page: {
    paddingTop: 32,
    paddingBottom: 32,
    paddingHorizontal: 36,
    fontFamily: 'Helvetica',
    fontSize: 9.2,
    color: '#1e293b',
    lineHeight: 1.38,
  },
  header: {
    borderLeftWidth: 3,
    borderLeftColor: '#1d4ed8',
    paddingLeft: 10,
    paddingBottom: 6,
    marginBottom: 12,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 10,
  },
  headerText: {
    flex: 1,
  },
  photo: {
    width: 52,
    height: 52,
    borderRadius: 26,
    objectFit: 'cover',
  },
  name: {
    fontSize: 19,
    fontFamily: 'Helvetica-Bold',
    color: '#0f172a',
    marginBottom: 2,
  },
  headline: {
    fontSize: 9.5,
    fontFamily: 'Helvetica-Bold',
    color: '#1d4ed8',
    marginBottom: 2,
  },
  subLine: {
    fontSize: 8.5,
    color: '#475569',
    marginTop: 2,
  },
  linksRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 10,
    marginTop: 3,
  },
  link: {
    fontSize: 8.5,
    color: '#1d4ed8',
    textDecoration: 'none',
  },
  section: {
    marginBottom: 10,
  },
  sectionTitle: {
    fontSize: 9.8,
    fontFamily: 'Helvetica-Bold',
    color: '#1d4ed8',
    textTransform: 'uppercase',
    letterSpacing: 0.9,
    borderBottomWidth: 1,
    borderBottomColor: '#dbeafe',
    paddingBottom: 2,
    marginBottom: 5,
  },
  itemRow: {
    marginBottom: 5,
  },
  rowBetween: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    gap: 8,
  },
  itemTitle: {
    fontFamily: 'Helvetica-Bold',
    fontSize: 9.4,
    color: '#0f172a',
    flexShrink: 1,
  },
  itemDate: {
    fontSize: 8.2,
    color: '#64748b',
    flexShrink: 0,
  },
  itemSubtitle: {
    fontSize: 8.5,
    color: '#334155',
    marginTop: 1,
  },
  itemDescription: {
    fontSize: 8.3,
    color: '#475569',
    marginTop: 2,
  },
  skillsGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 5,
  },
  skillPill: {
    fontSize: 8.2,
    backgroundColor: '#eff6ff',
    color: '#1e3a8a',
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 3,
  },
})

function renderSection(data: CanonicalResumeData, key: ResumeSectionKey, isModern: boolean) {
  const s = isModern ? modernStyles : atsStyles

  switch (key) {
    case 'summary':
      if (!data.summary) return null
      return (
        <View key={key} style={s.section}>
          <Text style={s.sectionTitle} minPresenceAhead={24}>Professional Summary</Text>
          <Text style={s.itemDescription}>{data.summary}</Text>
        </View>
      )

    case 'education':
      if (data.education.length === 0 && !data.semestersSummary) return null
      return (
        <View key={key} style={s.section}>
          <Text style={s.sectionTitle} minPresenceAhead={28}>Education</Text>
          {data.education.map((edu) => (
            <View key={edu.id} style={s.itemRow} wrap={false}>
              <View style={s.rowBetween}>
                <Text style={s.itemTitle}>{edu.degree}{edu.fieldOfStudy ? ` in ${edu.fieldOfStudy}` : ''}</Text>
                {edu.period ? <Text style={s.itemDate}>{edu.period}</Text> : null}
              </View>
              <Text style={s.itemSubtitle}>
                {edu.institution}{edu.score ? ` · Score: ${edu.score}` : ''}
              </Text>
            </View>
          ))}
          {data.semestersSummary ? <Text style={s.itemDescription}>{data.semestersSummary}</Text> : null}
        </View>
      )

    case 'skills':
      if (data.skills.length === 0) return null
      return (
        <View key={key} style={s.section}>
          <Text style={s.sectionTitle} minPresenceAhead={24}>Skills</Text>
          {isModern ? (
            <View style={modernStyles.skillsGrid}>
              {data.skills.map((skill) => (
                <Text key={skill} style={modernStyles.skillPill}>{skill}</Text>
              ))}
            </View>
          ) : (
            <Text style={atsStyles.skillsText}>{data.skills.join(' · ')}</Text>
          )}
        </View>
      )

    case 'internships':
    case 'projects': {
      const items = key === 'internships' ? data.internships : data.projects
      if (items.length === 0) return null
      return (
        <View key={key} style={s.section}>
          <Text style={s.sectionTitle} minPresenceAhead={28}>
            {key === 'internships' ? 'Internships & Experience' : 'Projects'}
          </Text>
          {items.map((item) => (
            <View key={item.id} style={s.itemRow} wrap={false}>
              <View style={s.rowBetween}>
                <Text style={s.itemTitle}>{item.title}</Text>
                {item.period ? <Text style={s.itemDate}>{item.period}</Text> : null}
              </View>
              <Text style={s.itemSubtitle}>
                {item.organization}{item.location ? ` · ${item.location}` : ''}
              </Text>
              {item.description ? <Text style={s.itemDescription}>{item.description}</Text> : null}
              {item.url ? <Link src={item.url} style={s.link}>{item.url}</Link> : null}
            </View>
          ))}
        </View>
      )
    }

    case 'achievements':
      if (data.achievements.length === 0) return null
      return (
        <View key={key} style={s.section}>
          <Text style={s.sectionTitle} minPresenceAhead={28}>Achievements & Co-Curricular</Text>
          {data.achievements.map((item) => (
            <View key={item.id} style={s.itemRow} wrap={false}>
              <View style={s.rowBetween}>
                <Text style={s.itemTitle}>{item.title}</Text>
                {item.dateLabel ? <Text style={s.itemDate}>{item.dateLabel}</Text> : null}
              </View>
              <Text style={s.itemSubtitle}>
                {[item.categoryCode, item.subtitle].filter(Boolean).join(' · ')}
              </Text>
              {item.description ? <Text style={s.itemDescription}>{item.description}</Text> : null}
            </View>
          ))}
        </View>
      )

    case 'certifications':
      if (data.certifications.length === 0) return null
      return (
        <View key={key} style={s.section}>
          <Text style={s.sectionTitle} minPresenceAhead={28}>Certifications</Text>
          {data.certifications.map((cert) => (
            <View key={cert.id} style={s.itemRow} wrap={false}>
              <View style={s.rowBetween}>
                <Text style={s.itemTitle}>{cert.title}</Text>
                {cert.dateLabel ? <Text style={s.itemDate}>{cert.dateLabel}</Text> : null}
              </View>
              <Text style={s.itemSubtitle}>
                {cert.issuer}{cert.credentialId ? ` · Credential ID: ${cert.credentialId}` : ''}
              </Text>
              {cert.url ? <Link src={cert.url} style={s.link}>{cert.url}</Link> : null}
            </View>
          ))}
        </View>
      )

    case 'research':
    case 'patents': {
      const items = key === 'research' ? data.research : data.patents
      if (items.length === 0) return null
      return (
        <View key={key} style={s.section}>
          <Text style={s.sectionTitle} minPresenceAhead={28}>
            {key === 'research' ? 'Research Publications' : 'Patents & IP'}
          </Text>
          {items.map((item) => (
            <View key={item.id} style={s.itemRow} wrap={false}>
              <View style={s.rowBetween}>
                <Text style={s.itemTitle}>{item.title}</Text>
                {item.dateLabel ? <Text style={s.itemDate}>{item.dateLabel}</Text> : null}
              </View>
              <Text style={s.itemSubtitle}>
                {[item.venue, item.identifier].filter(Boolean).join(' · ')}
              </Text>
              {item.url ? <Link src={item.url} style={s.link}>{item.url}</Link> : null}
            </View>
          ))}
        </View>
      )
    }
  }
}

export function ResumePdfDocument(props: { data: CanonicalResumeData } | CanonicalResumeInput) {
  const data = 'data' in props ? props.data : buildCanonicalResumeData(props)
  const isModern = data.template === 'modern-professional'
  const s = isModern ? modernStyles : atsStyles
  const academicParts = [data.header.course, data.header.department, data.header.enrollmentNumber].filter(Boolean)
  const contactParts = [data.header.email, data.header.phone, data.header.location].filter(Boolean)

  return (
    <Document title={`${data.header.name} - Resume`} author={data.header.name}>
      <Page size="A4" style={s.page} wrap>
        <View style={s.header}>
          <View style={isModern ? modernStyles.headerText : undefined}>
            <Text style={s.name}>{data.header.name}</Text>
            {isModern && data.header.headline ? (
              <Text style={modernStyles.headline}>{data.header.headline}</Text>
            ) : data.header.headline ? (
              <Text style={s.subLine}>{data.header.headline}</Text>
            ) : null}
            {academicParts.length > 0 ? <Text style={s.subLine}>{academicParts.join(' · ')}</Text> : null}
            {contactParts.length > 0 ? <Text style={s.subLine}>{contactParts.join(' · ')}</Text> : null}
            {data.header.links.length > 0 ? (
              <View style={s.linksRow}>
                {data.header.links.map((lk) => (
                  <Link key={lk.label} src={lk.url} style={s.link}>
                    {lk.label}: {lk.url}
                  </Link>
                ))}
              </View>
            ) : null}
          </View>
          {isModern && data.header.photoUrl ? (
            <Image src={data.header.photoUrl} style={modernStyles.photo} />
          ) : null}
        </View>

        {data.sectionOrder.map((sec) => renderSection(data, sec, isModern))}
      </Page>
    </Document>
  )
}
