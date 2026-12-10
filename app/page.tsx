'use client';

import React, { useCallback, useEffect, useState } from 'react';
import PublicRosterView from '@/components/PublicRosterView';
import AdminWorkspace from '@/components/AdminWorkspace';
import AdminAuthModal from '@/components/AdminAuthModal';

/**
 * Root Application Entry Point
 * - 100% Public View opens immediately with ZERO login or PIN required
 * - Supports direct QR/Bookmark URL `/?nurse=<employeeCode>`
 * - Nursing Supervisor Bearer token is kept strictly in React memory (never localStorage)
 */
export default function HomePage() {
  const [adminToken, setAdminToken] = useState<string | null>(null);
  const [adminActor, setAdminActor] = useState<string>('নার্সিং সুপারভাইজার');
  const [viewMode, setViewMode] = useState<'public' | 'admin'>('public');
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [initialNurseCode, setInitialNurseCode] = useState<string | null>(null);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const nurseParam = params.get('nurse');
    if (nurseParam && nurseParam.trim()) {
      const code = nurseParam.trim();
      queueMicrotask(() => setInitialNurseCode(code));
    }
  }, []);

  const handleOpenAdmin = useCallback(() => {
    if (adminToken) {
      setViewMode('admin');
    } else {
      setAuthModalOpen(true);
    }
  }, [adminToken]);

  const handleAuthenticated = useCallback((token: string, actor: string) => {
    setAdminToken(token);
    setAdminActor(actor || 'নার্সিং সুপারভাইজার');
    setViewMode('admin');
    setAuthModalOpen(false);
  }, []);

  const handleLogout = useCallback(async () => {
    if (adminToken) {
      try {
        await fetch('/api/auth/logout', {
          method: 'POST',
          headers: { Authorization: `Bearer ${adminToken}` },
        });
      } catch {
        // ignore network errors on logout
      }
    }
    setAdminToken(null);
    setViewMode('public');
  }, [adminToken]);

  return (
    <>
      {viewMode === 'admin' && adminToken ? (
        <AdminWorkspace
          token={adminToken}
          actor={adminActor}
          onSwitchToPublic={() => setViewMode('public')}
          onLogout={handleLogout}
        />
      ) : (
        <PublicRosterView
          initialNurseCode={initialNurseCode}
          isAdminAuthenticated={Boolean(adminToken)}
          onOpenAdmin={handleOpenAdmin}
        />
      )}

      <AdminAuthModal
        open={authModalOpen}
        onClose={() => setAuthModalOpen(false)}
        onAuthenticated={handleAuthenticated}
      />
    </>
  );
}
