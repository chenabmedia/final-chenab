import React, { useRef, useState } from 'react';
import { Image as ImageIcon, RefreshCw, Trash2, Upload } from 'lucide-react';
import { replaceMediaFile, uploadMediaFiles } from '../../lib/adminApi';
import type { ClientAdminActor } from '../../lib/firestoreClient';
import { buildThumbnailUrl } from '../../lib/imagekit';
import type {
  AssociatedEntityType,
  MediaCategory,
  MediaItem,
} from '../../types/media';
import { MediaPickerModal } from './MediaPickerModal';

interface CmsImageFieldProps {
  label: string;
  description?: string;
  mediaId?: string;
  imageUrl?: string;
  aspectClass?: string;
  category: MediaCategory;
  associatedEntityType: AssociatedEntityType;
  associatedEntityId: string;
  mediaItems: MediaItem[];
  getToken: () => Promise<string | null>;
  actor: ClientAdminActor;
  onAssign: (media: MediaItem) => Promise<void>;
  onRemove: () => Promise<void>;
  onLibraryChanged: (nextItems: MediaItem[], refreshAll?: boolean) => void;
}

export function CmsImageField({
  label,
  description,
  mediaId,
  imageUrl,
  aspectClass = 'aspect-square',
  category,
  associatedEntityType,
  associatedEntityId,
  mediaItems,
  getToken,
  actor,
  onAssign,
  onRemove,
  onLibraryChanged,
}: CmsImageFieldProps) {
  const uploadInputRef = useRef<HTMLInputElement>(null);
  const replaceInputRef = useRef<HTMLInputElement>(null);

  const [pickerOpen, setPickerOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const linkedRecord = mediaId ? mediaItems.find((item) => item.id === mediaId) : undefined;
  const canReplaceMedia = actor.role === 'super_admin' || actor.role === 'admin';

  const handleDirectUpload = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;

    setBusy(true);
    setErrorMessage(null);
    setStatusMessage(null);
    try {
      const token = await getToken();
      if (!token) throw new Error('Your administrator session expired. Please sign in again.');
      const uploaded = await uploadMediaFiles(token, actor, {
        files: [file],
        displayNames: [label],
        category,
        associatedEntityType,
        associatedEntityId,
      });
      const created = uploaded[0];
      if (created) {
        onLibraryChanged([created, ...mediaItems]);
        await onAssign(created);
        setStatusMessage('Uploaded to Firestore & linked in draft.');
      }
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : 'Upload failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleReplace = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;

    setBusy(true);
    setErrorMessage(null);
    setStatusMessage(null);
    try {
      const token = await getToken();
      if (!token) throw new Error('Your administrator session expired. Please sign in again.');
      if (linkedRecord) {
        const { item } = await replaceMediaFile(token, actor, linkedRecord, file);
        const updatedList = mediaItems.map((entry) => (entry.id === item.id ? item : entry));
        onLibraryChanged(updatedList, true);
        setStatusMessage('Image replaced and propagated across linked Firestore records.');
      } else {
        const uploaded = await uploadMediaFiles(token, actor, {
          files: [file],
          displayNames: [label],
          category,
          associatedEntityType,
          associatedEntityId,
        });
        const created = uploaded[0];
        if (created) {
          onLibraryChanged([created, ...mediaItems]);
          await onAssign(created);
          setStatusMessage('Image replaced and linked in draft.');
        }
      }
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : 'Replace failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleRemove = async () => {
    setBusy(true);
    setErrorMessage(null);
    setStatusMessage(null);
    try {
      await onRemove();
      setStatusMessage('Image removed from this slot (original asset kept in Media Library).');
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : 'Could not remove image.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="border border-[#222222] bg-[#0E0E0E] p-5 rounded-[16px]">
      <div className="flex flex-col gap-5 sm:flex-row sm:items-start">
        {/* Preview Thumbnail */}
        <div
          className={`w-full sm:w-36 shrink-0 overflow-hidden border border-[#262626] bg-[#0A0A0A] rounded-[12px] ${aspectClass}`}
        >
          {imageUrl ? (
            <img
              src={buildThumbnailUrl(imageUrl)}
              alt={label}
              referrerPolicy="no-referrer"
              className="h-full w-full object-cover"
            />
          ) : (
            <div className="flex h-full w-full flex-col items-center justify-center p-3 text-center text-[#666666]">
              <ImageIcon className="h-5 w-5" aria-hidden="true" />
              <span className="mt-2 font-mono text-[10px] uppercase">No Image</span>
            </div>
          )}
        </div>

        {/* Details & 4 Required Actions */}
        <div className="flex-1 min-w-0">
          <p className="font-display text-base font-medium text-[#F5F5F5]">{label}</p>
          {description ? <p className="mt-1 text-xs text-[#999999]">{description}</p> : null}

          <p className="mt-2 font-mono text-[11px] text-[#777777] truncate">
            {linkedRecord
              ? `${linkedRecord.displayName} · ${linkedRecord.folder}`
              : imageUrl
                ? 'Assigned image URL'
                : 'Unassigned — archival plate displayed on public site'}
          </p>

          <div className="mt-4 flex flex-wrap gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={() => uploadInputRef.current?.click()}
              className="inline-flex min-h-[38px] items-center gap-1.5 bg-[#F5F5F5] px-3.5 py-2 text-[11px] font-semibold tracking-[0.12em] text-[#0A0A0A] uppercase whitespace-nowrap transition-opacity hover:opacity-90 disabled:opacity-50 rounded-[12px]"
            >
              <Upload className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Upload New</span>
            </button>

            <button
              type="button"
              disabled={busy}
              onClick={() => setPickerOpen(true)}
              className="inline-flex min-h-[38px] items-center gap-1.5 border border-[#2E2E2E] px-3.5 py-2 text-[11px] font-medium tracking-[0.12em] text-[#F5F5F5] uppercase whitespace-nowrap transition-colors hover:border-[#F5F5F5] disabled:opacity-50 rounded-[12px]"
            >
              <ImageIcon className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Select Library</span>
            </button>

            {imageUrl ? (
              <>
                {canReplaceMedia || !linkedRecord ? (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => replaceInputRef.current?.click()}
                    className="inline-flex min-h-[38px] items-center gap-1.5 border border-[#2E2E2E] px-3.5 py-2 text-[11px] font-medium tracking-[0.12em] text-[#F5F5F5] uppercase whitespace-nowrap transition-colors hover:border-[#F5F5F5] disabled:opacity-50 rounded-[12px]"
                  >
                    <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Replace</span>
                  </button>
                ) : null}

                <button
                  type="button"
                  disabled={busy}
                  onClick={handleRemove}
                  className="inline-flex min-h-[38px] items-center gap-1.5 border border-[#2A2A2A] px-3.5 py-2 text-[11px] font-medium tracking-[0.12em] text-[#999999] uppercase whitespace-nowrap transition-colors hover:border-[#F5F5F5] hover:text-[#F5F5F5] disabled:opacity-50 rounded-[12px]"
                >
                  <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Remove</span>
                </button>
              </>
            ) : null}
          </div>

          {statusMessage ? (
            <p role="status" className="mt-3 text-xs text-[#CCCCCC]">
              {statusMessage}
            </p>
          ) : null}
          {errorMessage ? (
            <p role="alert" className="mt-3 text-xs text-[#F5F5F5] underline underline-offset-4">
              {errorMessage}
            </p>
          ) : null}
        </div>
      </div>

      {/* Hidden Accessible File Inputs */}
      <input
        ref={uploadInputRef}
        type="file"
        accept="image/jpeg,image/png,image/webp,image/avif"
        onChange={handleDirectUpload}
        aria-label={`Upload new image for ${label}`}
        className="sr-only"
      />
      <input
        ref={replaceInputRef}
        type="file"
        accept="image/jpeg,image/png,image/webp,image/avif"
        onChange={handleReplace}
        aria-label={`Replace image for ${label}`}
        className="sr-only"
      />

      <MediaPickerModal
        open={pickerOpen}
        items={mediaItems}
        initialCategory={category}
        currentMediaId={mediaId}
        onSelect={async (selected) => {
          setBusy(true);
          setErrorMessage(null);
          try {
            await onAssign(selected);
            setStatusMessage(`Assigned "${selected.displayName}" from Media Library.`);
          } catch (error) {
            setErrorMessage(error instanceof Error ? error.message : 'Failed to assign image.');
          } finally {
            setBusy(false);
          }
        }}
        onClose={() => setPickerOpen(false)}
      />
    </div>
  );
}
