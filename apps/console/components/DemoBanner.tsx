'use client';

import { useAuth } from './AuthProvider';

export function DemoBanner() {
  const { demo } = useAuth();
  if (!demo.enabled) return null;
  return (
    <div className="bg-amber-100 px-4 py-1.5 text-center text-xs font-medium text-amber-900">
      Public demo — data resets nightly. Applicants are synthetic.
    </div>
  );
}
