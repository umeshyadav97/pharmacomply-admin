'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { Check, Copy, Download, Printer, Settings } from 'lucide-react';
import { useWorkspace } from '@/components/auth-provider';
import { PermissionGuard } from '@/components/permission-guard';
import { QrCodeSvg } from '@/components/qr-code-card';
import { useToast } from '@/components/toast-provider';
import { Badge, Btn, Card, LoadingState, Title } from '@/components/ui';
import { buildQrSvg } from '@/lib/qr';
import { repositories } from '@/lib/repositories';

function QrCodeContent() {
  const toast = useToast();
  const { activePharmacy } = useWorkspace();
  const [baseUrl, setBaseUrl] = useState('https://pharmacomply.example/p');
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    repositories.settings.getDefaultSiteBaseUrl().then(setBaseUrl);
  }, []);

  if (!activePharmacy) return <LoadingState label="Generating QR code..." />;

  const publicUrl = `${baseUrl}/${activePharmacy.website.publicUrlSlug || activePharmacy.slug}`;

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(publicUrl);
      setCopied(true);
      toast.success('Copied', 'QR destination URL copied.');
      setTimeout(() => setCopied(false), 2000);
    } catch {
      toast.info('Copy URL', publicUrl);
    }
  };

  const downloadSvg = () => {
    const svg = buildQrSvg(publicUrl, { fg: '#123b33', bg: '#ffffff', quietZone: 4 });
    const blob = new Blob([svg], { type: 'image/svg+xml;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `${activePharmacy.slug}-qr.svg`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
    toast.success('SVG downloaded', `${activePharmacy.slug}-qr.svg`);
  };

  const downloadPng = () => {
    const svg = buildQrSvg(publicUrl, { fg: '#123b33', bg: '#ffffff', quietZone: 4 });
    const img = new Image();
    const blob = new Blob([svg], { type: 'image/svg+xml;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    img.onload = () => {
      const size = 1024;
      const canvas = document.createElement('canvas');
      canvas.width = size;
      canvas.height = size;
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, size, size);
        ctx.drawImage(img, 0, 0, size, size);
        const pngUrl = canvas.toDataURL('image/png');
        const link = document.createElement('a');
        link.href = pngUrl;
        link.download = `${activePharmacy.slug}-qr.png`;
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
        toast.success('PNG downloaded', `${activePharmacy.slug}-qr.png`);
      }
      URL.revokeObjectURL(url);
    };
    img.src = url;
  };

  return (
    <>
      <Title
        eyebrow="Public Website"
        title="QR code"
        desc={`Download or print the counter QR code for ${activePharmacy.name}.`}
        action={
          <>
            <Link href="/admin/website">
              <Btn secondary>
                <Settings size={16} /> Website settings
              </Btn>
            </Link>
            <Btn onClick={downloadPng}>
              <Download size={16} /> Download PNG
            </Btn>
          </>
        }
      />

      <div className="grid gap-6 xl:grid-cols-[1fr_1.1fr]">
        {/* Printable Counter Standee Card */}
        <Card className="flex flex-col items-center bg-gradient-to-b from-white to-[#f2f8f5] p-8 text-center">
          <div className="mb-4 inline-flex items-center gap-2 rounded-full bg-brand-600 px-3.5 py-1 text-xs font-bold text-white">
            <img
              src="/pharmacomply-logo.png"
              alt=""
              className="h-4 w-4 rounded-[4px] bg-white/95 object-contain p-[1px]"
            />{' '}
            PharmaComply Pharmacy
          </div>
          <h2 className="text-xl font-bold text-[#123b33]">{activePharmacy.name}</h2>
          <p className="mt-1 max-w-xs text-xs text-slate-500">
            {activePharmacy.website.qrHeadline || 'Scan to check medicine availability & hours'}
          </p>

          <div className="my-6 rounded-3xl border border-[#dce6e1] bg-white p-5 shadow-soft">
            <QrCodeSvg value={publicUrl} size={220} />
          </div>

          <div className="max-w-xs truncate rounded-lg bg-white/80 px-3 py-1.5 text-[11px] font-medium text-brand-700 ring-1 ring-brand-100">
            {publicUrl}
          </div>
          <p className="mt-3 text-[11px] text-slate-400">
            {activePharmacy.city}, {activePharmacy.state} · {activePharmacy.phone}
          </p>
        </Card>

        <div className="space-y-5">
          <Card>
            <div className="mb-3 flex items-center justify-between">
              <h3 className="font-bold text-[#123b33]">Destination URL</h3>
              <Badge dot tone={activePharmacy.website.isPublished ? 'green' : 'amber'}>
                {activePharmacy.website.isPublished ? 'Published' : 'Draft'}
              </Badge>
            </div>
            <div className="flex items-center gap-2 rounded-xl border border-[#dce6e1] bg-[#f7faf8] px-3 py-2.5 text-xs">
              <span className="min-w-0 flex-1 truncate font-semibold text-[#123b33]">
                {publicUrl}
              </span>
              <button
                type="button"
                onClick={handleCopy}
                className="rounded-lg p-1.5 text-brand-700 hover:bg-brand-100/70"
                aria-label="Copy QR URL"
              >
                {copied ? <Check size={14} /> : <Copy size={14} />}
              </button>
            </div>

            <div className="mt-5 flex flex-wrap gap-2.5">
              <Btn onClick={downloadPng}>
                <Download size={15} /> Download PNG (1024px)
              </Btn>
              <Btn secondary onClick={downloadSvg}>
                <Download size={15} /> Download SVG
              </Btn>
              <Btn secondary onClick={() => window.print()}>
                <Printer size={15} /> Print standee
              </Btn>
            </div>
          </Card>

          <Card>
            <h3 className="text-sm font-bold text-[#123b33]">Placement tips</h3>
            <ul className="mt-3 space-y-2 text-xs leading-5 text-slate-600">
              <li>• Place the printed QR standee at eye level near your dispensing counter.</li>
              <li>• Keep a clean white border around the QR code for fast mobile scanning.</li>
              <li>• Verify your medicine visibility preferences before publishing your page.</li>
            </ul>
          </Card>
        </div>
      </div>
    </>
  );
}

export default function QrPage() {
  return (
    <PermissionGuard required={['website.view']}>
      <QrCodeContent />
    </PermissionGuard>
  );
}
