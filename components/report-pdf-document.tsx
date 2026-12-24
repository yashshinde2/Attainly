'use client'

import { Document, Page, Text, View, StyleSheet } from '@react-pdf/renderer'
import type { ReportTableResult } from '@/lib/report-types'

const styles = StyleSheet.create({
  page: {
    paddingTop: 30,
    paddingBottom: 38,
    paddingHorizontal: 28,
    fontFamily: 'Helvetica',
    fontSize: 8.5,
    color: '#1e293b',
  },
  header: {
    borderBottomWidth: 1.5,
    borderBottomColor: '#0f172a',
    paddingBottom: 8,
    marginBottom: 10,
  },
  brand: {
    fontSize: 8,
    color: '#64748b',
    textTransform: 'uppercase',
    letterSpacing: 0.8,
  },
  title: {
    fontSize: 15,
    fontFamily: 'Helvetica-Bold',
    color: '#0f172a',
    marginTop: 3,
  },
  subtitle: {
    fontSize: 8.5,
    color: '#475569',
    marginTop: 2,
  },
  meta: {
    fontSize: 7.5,
    color: '#475569',
    marginTop: 4,
  },
  previewBadge: {
    marginTop: 4,
    paddingVertical: 2,
    paddingHorizontal: 6,
    alignSelf: 'flex-start',
    backgroundColor: '#fef3c7',
    color: '#92400e',
    fontSize: 7.5,
    fontFamily: 'Helvetica-Bold',
    borderRadius: 2,
  },
  metricsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    marginBottom: 10,
  },
  metricPill: {
    borderWidth: 0.5,
    borderColor: '#cbd5e1',
    borderRadius: 3,
    paddingVertical: 3,
    paddingHorizontal: 6,
    marginRight: 6,
    marginBottom: 4,
    backgroundColor: '#f8fafc',
  },
  metricLabel: {
    fontSize: 6.5,
    color: '#64748b',
  },
  metricValue: {
    fontSize: 8.5,
    fontFamily: 'Helvetica-Bold',
    color: '#0f172a',
  },
  table: {
    width: '100%',
    borderWidth: 0.75,
    borderColor: '#cbd5e1',
  },
  tableRowHeader: {
    flexDirection: 'row',
    backgroundColor: '#1e293b',
    borderBottomWidth: 0.75,
    borderBottomColor: '#0f172a',
  },
  tableRow: {
    flexDirection: 'row',
    borderBottomWidth: 0.5,
    borderBottomColor: '#e2e8f0',
  },
  tableRowAlt: {
    flexDirection: 'row',
    backgroundColor: '#f8fafc',
    borderBottomWidth: 0.5,
    borderBottomColor: '#e2e8f0',
  },
  cellHeader: {
    flex: 1,
    padding: 5,
    fontFamily: 'Helvetica-Bold',
    fontSize: 7.5,
    color: '#ffffff',
  },
  cell: {
    flex: 1,
    padding: 4.5,
    fontSize: 7.5,
    color: '#334155',
  },
  empty: {
    padding: 16,
    textAlign: 'center',
    color: '#64748b',
    fontSize: 9,
  },
  footer: {
    position: 'absolute',
    bottom: 16,
    left: 28,
    right: 28,
    flexDirection: 'row',
    justifyContent: 'space-between',
    fontSize: 7,
    color: '#64748b',
    borderTopWidth: 0.5,
    borderTopColor: '#cbd5e1',
    paddingTop: 4,
  },
})

export function ReportPdfDocument({ result }: { result: ReportTableResult }) {
  const isPreviewSubset =
    typeof result.totalRows === 'number' && result.totalRows > result.rows.length
  const appliedFilterEntries = Object.entries(result.appliedFilters ?? {})

  return (
    <Document>
      <Page
        size="A4"
        orientation={result.columns.length > 4 ? 'landscape' : 'portrait'}
        style={styles.page}
        wrap
      >
        <View style={styles.header}>
          <Text style={styles.brand}>
            {result.institutionName ?? 'Attainly Institutional Report'}
          </Text>
          <Text style={styles.title}>{result.title}</Text>
          <Text style={styles.subtitle}>{result.subtitle}</Text>
          <Text style={styles.meta}>
            Generated: {new Date(result.generatedAt).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })} IST •{' '}
            Scope: {result.verificationScope ?? 'Verified records only'} •{' '}
            {isPreviewSubset
              ? `Preview export: ${result.rows.length} of ${result.totalRows} matching rows`
              : `Total matching rows: ${result.totalRows ?? result.rows.length}`}
            {appliedFilterEntries.length > 0
              ? ` • Filters: ${appliedFilterEntries.map(([k, v]) => `${k}=${v}`).join(', ')}`
              : ''}
          </Text>
          {isPreviewSubset && (
            <Text style={styles.previewBadge}>
              PREVIEW ONLY — Export XLSX/CSV for the complete {result.totalRows}-row dataset
            </Text>
          )}
        </View>

        {result.summaryMetrics && result.summaryMetrics.length > 0 && (
          <View style={styles.metricsRow} wrap={false}>
            {result.summaryMetrics.map((m, idx) => (
              <View key={`${m.label}-${idx}`} style={styles.metricPill}>
                <Text style={styles.metricLabel}>{m.label}</Text>
                <Text style={styles.metricValue}>{String(m.value)}</Text>
              </View>
            ))}
          </View>
        )}

        <View style={styles.table}>
          <View style={styles.tableRowHeader} fixed>
            {result.columns.map((col) => (
              <Text key={col.key} style={styles.cellHeader}>
                {col.label}
              </Text>
            ))}
          </View>
          {result.rows.length === 0 ? (
            <Text style={styles.empty}>No records matched the selected filters.</Text>
          ) : (
            result.rows.map((row, idx) => (
              <View
                key={idx}
                style={idx % 2 === 1 ? styles.tableRowAlt : styles.tableRow}
                wrap={false}
              >
                {result.columns.map((col) => (
                  <Text key={col.key} style={styles.cell}>
                    {row[col.key] !== undefined && row[col.key] !== null
                      ? String(row[col.key])
                      : ''}
                  </Text>
                ))}
              </View>
            ))
          )}
        </View>

        <View style={styles.footer} fixed>
          <Text>
            {result.countingUnit ?? result.title}
          </Text>
          <Text
            render={({ pageNumber, totalPages }) =>
              `Page ${pageNumber} of ${totalPages}`
            }
          />
        </View>
      </Page>
    </Document>
  )
}
