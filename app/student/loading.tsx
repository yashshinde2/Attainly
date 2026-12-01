export default function StudentLoading() {
  return (
    <div className="space-y-6 animate-pulse" aria-busy="true" aria-label="Loading student workspace">
      <div className="h-24 rounded-2xl bg-muted/60" />
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="h-28 rounded-2xl bg-muted/60" />
        <div className="h-28 rounded-2xl bg-muted/60" />
        <div className="h-28 rounded-2xl bg-muted/60" />
        <div className="h-28 rounded-2xl bg-muted/60" />
      </div>
      <div className="h-72 rounded-2xl bg-muted/60" />
    </div>
  )
}
