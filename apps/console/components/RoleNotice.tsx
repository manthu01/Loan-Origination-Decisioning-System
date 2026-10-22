/** Shown in place of a page section the signed-in role can't use. */
export function RoleNotice({ reason }: { reason: string }) {
  return <div className="card text-center text-sm text-slate-500">{reason}.</div>;
}
