import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  Copy,
  Crop,
  Folder,
  RefreshCw,
  Search,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {
  deleteMediaRecord,
  replaceMediaFile,
  updateMediaMetadata,
  uploadMediaFiles,
} from '../../lib/adminApi';
import type { ClientAdminActor } from '../../lib/firestoreClient';
import {
  buildCategoryFolder,
  buildThumbnailUrl,
  filterMediaItems,
  formatFileSize,
} from '../../lib/imagekit';
import { validateImageDimensions, type AspectPresetId } from '../../lib/mediaValidation';
import {
  MEDIA_CATEGORIES,
  type AssociatedEntityType,
  type CmsState,
  type MediaCategory,
  type MediaItem,
} from '../../types/media';
import { ImageCropModal } from './ImageCropModal';

interface StagedUpload {
  id: string;
  file: File;
  previewUrl: string;
  displayName: string;
  width?: number;
  height?: number;
  dimensionError?: string;
  dimensionWarning?: string;
}

function getDefaultPresetForCategory(category: MediaCategory): AspectPresetId {
  switch (category) {
    case 'Release artwork':
    case 'Artist photographs':
      return 'square';
    case 'Event posters':
    case 'Promotional graphics':
      return 'poster';
    case 'Homepage banners':
      return 'landscape';
    default:
      return 'free';
  }
}

interface MediaLibrarySectionProps {
  getToken: () => Promise<string | null>;
  actor: ClientAdminActor;
  items: MediaItem[];
  cms: CmsState;
  imagekitConfigured: boolean;
  onItemsChange: (items: MediaItem[], refreshAll?: boolean) => void;
}

export function MediaLibrarySection({
  getToken,
  actor,
  items,
  cms,
  imagekitConfigured,
  onItemsChange,
}: MediaLibrarySectionProps) {
  const canDeleteMedia = actor.role === 'super_admin' || actor.role === 'admin';
  const canReplaceMedia = actor.role === 'super_admin' || actor.role === 'admin';
  const fileInputRef = useRef<HTMLInputElement>(null);
  const replaceInputRef = useRef<HTMLInputElement>(null);

  // Staged upload queue (preview before upload)
  const [stagedFiles, setStagedFiles] = useState<StagedUpload[]>([]);
  const [dragActive, setDragActive] = useState(false);
  const [uploadCategory, setUploadCategory] = useState<MediaCategory>('Release artwork');
  const [uploadSubfolder, setUploadSubfolder] = useState('');
  const [associatedType, setAssociatedType] = useState<AssociatedEntityType>('none');
  const [associatedId, setAssociatedId] = useState('');
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [uploadNotice, setUploadNotice] = useState<string | null>(null);

  // Browse filters
  const [filterCategory, setFilterCategory] = useState<'All' | MediaCategory>('All');
  const [filterFolder, setFilterFolder] = useState<'All' | string>('All');
  const [searchQuery, setSearchQuery] = useState('');

  // Inspector & actions
  const [selectedItemId, setSelectedItemId] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [editDisplayName, setEditDisplayName] = useState('');
  const [editCategory, setEditCategory] = useState<MediaCategory>('General media');
  const [editSubfolder, setEditSubfolder] = useState('');
  const [savingMeta, setSavingMeta] = useState(false);
  const [replacing, setReplacing] = useState(false);
  const [inspectorNotice, setInspectorNotice] = useState<string | null>(null);

  // Delete confirmation modal
  const [confirmDeleteItem, setConfirmDeleteItem] = useState<MediaItem | null>(null);
  const [deleteRemoteAsset, setDeleteRemoteAsset] = useState(false);
  const [deleting, setDeleting] = useState(false);

  // Crop tool modal state
  const [cropTargetId, setCropTargetId] = useState<string | null>(null);
  const stagedPreviewUrlsRef = useRef<string[]>([]);

  const selectedItem = useMemo(
    () => items.find((item) => item.id === selectedItemId) ?? null,
    [items, selectedItemId]
  );

  const cropTarget = useMemo(
    () => stagedFiles.find((entry) => entry.id === cropTargetId) ?? null,
    [stagedFiles, cropTargetId]
  );

  const activePreset = useMemo(
    () => getDefaultPresetForCategory(uploadCategory),
    [uploadCategory]
  );

  const hasDimensionBlockingError = useMemo(
    () => stagedFiles.some((entry) => Boolean(entry.dimensionError)),
    [stagedFiles]
  );

  useEffect(() => {
    if (!selectedItem) return;
    setEditDisplayName(selectedItem.displayName);
    setEditCategory(selectedItem.category);
    setEditSubfolder(selectedItem.folder.split('/').slice(3).join('-'));
    setInspectorNotice(null);
  }, [selectedItem]);

  useEffect(() => {
    stagedPreviewUrlsRef.current = stagedFiles.map((entry) => entry.previewUrl);
  }, [stagedFiles]);

  useEffect(() => {
    return () => {
      stagedPreviewUrlsRef.current.forEach((url) => URL.revokeObjectURL(url));
    };
  }, []);

  // Re-evaluate dimension recommendation warnings when upload category changes
  useEffect(() => {
    setStagedFiles((prev) =>
      prev.map((entry) => {
        if (!entry.width || !entry.height) return entry;
        const res = validateImageDimensions(entry.width, entry.height, activePreset);
        return {
          ...entry,
          dimensionError: res.error,
          dimensionWarning: res.warning,
        };
      })
    );
  }, [activePreset]);

  const availableFolders = useMemo(() => {
    const set = new Set<string>();
    items.forEach((item) => {
      if (item.folder) set.add(item.folder);
    });
    return Array.from(set).sort();
  }, [items]);

  const filteredItems = useMemo(
    () =>
      filterMediaItems(items, {
        category: filterCategory,
        folder: filterFolder,
        search: searchQuery,
      }),
    [items, filterCategory, filterFolder, searchQuery]
  );

  const stageFileList = (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    setUploadError(null);
    setUploadNotice(null);

    const nextEntries: StagedUpload[] = [];
    for (const file of Array.from(fileList)) {
      if (!['image/jpeg', 'image/png', 'image/webp', 'image/avif'].includes(file.type)) {
        setUploadError(`Skipped "${file.name}": only JPEG, PNG, WebP, and AVIF are supported.`);
        continue;
      }
      if (file.size > 10 * 1024 * 1024) {
        setUploadError(`Skipped "${file.name}": exceeds 10 MB upload limit.`);
        continue;
      }
      const entryId = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      const previewUrl = URL.createObjectURL(file);
      nextEntries.push({
        id: entryId,
        file,
        previewUrl,
        displayName: file.name.replace(/\.[^/.]+$/, ''),
      });
    }

    if (nextEntries.length > 0) {
      let accepted = false;
      setStagedFiles((prev) => {
        const merged = [...prev, ...nextEntries].slice(0, 10);
        const totalBytes = merged.reduce((sum, entry) => sum + entry.file.size, 0);
        if (totalBytes > 25 * 1024 * 1024) {
          setUploadError('Total staged batch exceeds the 25 MB per-request upload limit. Upload fewer files per batch.');
          nextEntries.forEach((entry) => URL.revokeObjectURL(entry.previewUrl));
          return prev;
        }
        accepted = true;
        return merged;
      });

      if (accepted) {
        for (const entry of nextEntries) {
          const probe = new Image();
          probe.onload = () => {
            const width = probe.naturalWidth;
            const height = probe.naturalHeight;
            const check = validateImageDimensions(width, height, activePreset);
            setStagedFiles((prev) =>
              prev.map((item) =>
                item.id === entry.id
                  ? {
                      ...item,
                      width,
                      height,
                      dimensionError: check.error,
                      dimensionWarning: check.warning,
                    }
                  : item
              )
            );
          };
          probe.onerror = () => {
            setStagedFiles((prev) =>
              prev.map((item) =>
                item.id === entry.id
                  ? { ...item, dimensionError: 'Could not read image dimensions from file.' }
                  : item
              )
            );
          };
          probe.src = entry.previewUrl;
        }
      }
    }
  };

  const handleRemoveStaged = (id: string) => {
    setStagedFiles((prev) => {
      const target = prev.find((item) => item.id === id);
      if (target) URL.revokeObjectURL(target.previewUrl);
      return prev.filter((item) => item.id !== id);
    });
    if (cropTargetId === id) {
      setCropTargetId(null);
    }
  };

  const handleConfirmCrop = (
    croppedFile: File,
    dimensions: { width: number; height: number }
  ) => {
    if (!cropTargetId) return;
    const nextPreview = URL.createObjectURL(croppedFile);
    const check = validateImageDimensions(dimensions.width, dimensions.height, activePreset);

    setStagedFiles((prev) =>
      prev.map((entry) => {
        if (entry.id !== cropTargetId) return entry;
        URL.revokeObjectURL(entry.previewUrl);
        return {
          ...entry,
          file: croppedFile,
          previewUrl: nextPreview,
          width: dimensions.width,
          height: dimensions.height,
          dimensionError: check.error,
          dimensionWarning: check.warning,
        };
      })
    );
    setCropTargetId(null);
  };

  const handleUploadSubmit = async () => {
    if (stagedFiles.length === 0) return;
    if (hasDimensionBlockingError) {
      setUploadError('One or more staged images fail minimum/maximum pixel bounds (200 × 200 px minimum).');
      return;
    }
    setUploading(true);
    setUploadError(null);
    setUploadNotice(null);

    try {
      const token = await getToken();
      if (!token) throw new Error('Administrator session expired. Please sign in again.');
      const uploaded = await uploadMediaFiles(token, actor, {
        files: stagedFiles.map((entry) => entry.file),
        displayNames: stagedFiles.map((entry) => entry.displayName),
        category: uploadCategory,
        subfolder: uploadSubfolder,
        associatedEntityType: associatedType,
        associatedEntityId: associatedId,
      });

      stagedFiles.forEach((entry) => URL.revokeObjectURL(entry.previewUrl));
      setStagedFiles([]);
      setUploadSubfolder('');
      onItemsChange([...uploaded, ...items], true);
      setUploadNotice(
        `Uploaded ${uploaded.length} ${uploaded.length === 1 ? 'image' : 'images'} to ${uploadCategory} and saved metadata to Firestore.`
      );
      if (uploaded[0]) {
        setSelectedItemId(uploaded[0].id);
      }
    } catch (error) {
      setUploadError(error instanceof Error ? error.message : 'Upload failed.');
    } finally {
      setUploading(false);
    }
  };

  const handleCopyUrl = async (item: MediaItem) => {
    const fullUrl = item.url.startsWith('http')
      ? item.url
      : `${window.location.origin}${item.url}`;
    try {
      await navigator.clipboard.writeText(fullUrl);
      setCopiedId(item.id);
      setTimeout(() => setCopiedId((prev) => (prev === item.id ? null : prev)), 2000);
    } catch {
      setInspectorNotice('Copy failed — select and copy the URL directly.');
    }
  };

  const handleSaveMetadata = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!selectedItem) return;
    setSavingMeta(true);
    setInspectorNotice(null);
    try {
      const token = await getToken();
      if (!token) throw new Error('Administrator session expired. Please sign in again.');
      const nextItem: MediaItem = {
        ...selectedItem,
        displayName: editDisplayName.trim() || selectedItem.displayName,
        category: editCategory,
        folder: buildCategoryFolder(editCategory, editSubfolder),
      };
      const updated = await updateMediaMetadata(token, actor, nextItem);
      onItemsChange(
        items.map((item) => (item.id === updated.id ? updated : item)),
        false
      );
      setInspectorNotice('Metadata saved to Firestore.');
    } catch (error) {
      setInspectorNotice(error instanceof Error ? error.message : 'Failed to update metadata.');
    } finally {
      setSavingMeta(false);
    }
  };

  const handleReplaceImage = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file || !selectedItem) return;

    setReplacing(true);
    setInspectorNotice(null);
    try {
      const token = await getToken();
      if (!token) throw new Error('Administrator session expired. Please sign in again.');
      const { item } = await replaceMediaFile(token, actor, selectedItem, file, editDisplayName);
      onItemsChange(
        items.map((entry) => (entry.id === item.id ? item : entry)),
        true
      );
      setInspectorNotice('Image replaced. Linked Firestore draft and published records updated.');
    } catch (error) {
      setInspectorNotice(error instanceof Error ? error.message : 'Replacement failed.');
    } finally {
      setReplacing(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!confirmDeleteItem || !canDeleteMedia) return;
    setDeleting(true);
    try {
      const token = await getToken();
      if (!token) throw new Error('Administrator session expired. Please sign in again.');
      await deleteMediaRecord(token, actor, confirmDeleteItem, deleteRemoteAsset);
      onItemsChange(
        items.filter((item) => item.id !== confirmDeleteItem.id),
        true
      );
      if (selectedItemId === confirmDeleteItem.id) {
        setSelectedItemId(null);
      }
      setConfirmDeleteItem(null);
      setDeleteRemoteAsset(false);
    } catch (error) {
      setInspectorNotice(error instanceof Error ? error.message : 'Deletion failed.');
      setConfirmDeleteItem(null);
    } finally {
      setDeleting(false);
    }
  };

  const associatedOptions = useMemo(() => {
    if (associatedType === 'artist') {
      return cms.artists.map((a) => ({ id: a.id, label: a.name }));
    }
    if (associatedType === 'release') {
      return cms.releases.map((r) => ({ id: r.id, label: `${r.catalogNumber} — ${r.title}` }));
    }
    if (associatedType === 'event') {
      return cms.events.map((e) => ({ id: e.id, label: e.title }));
    }
    return [];
  }, [associatedType, cms.artists, cms.releases, cms.events]);

  return (
    <div className="space-y-10">
      {/* Header */}
      <div className="flex flex-col gap-3 border-b border-[#222222] pb-6 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="font-mono text-[11px] tracking-[0.18em] text-[#888888] uppercase">
            Integrated ImageKit Media Library
          </p>
          <h1 className="mt-2 font-display text-3xl font-medium tracking-[-0.02em] text-[#F5F5F5]">
            Media Library
          </h1>
          <p className="mt-2 text-sm text-[#999999]">
            Upload, organize, inspect, and replace imagery directly from the CHENAB Admin Portal.
          </p>
        </div>

        <div className="text-left sm:text-right">
          <p className="font-mono text-xs tabular-nums text-[#CCCCCC]">
            {items.length} {items.length === 1 ? 'asset' : 'assets'} · {availableFolders.length}{' '}
            {availableFolders.length === 1 ? 'folder' : 'folders'}
          </p>
          <p className="mt-1 font-mono text-[11px] text-[#777777]">
            Delivery: {imagekitConfigured ? 'ImageKit Live CDN' : 'Local Preview (Set ImageKit Env for CDN)'}
          </p>
        </div>
      </div>

      {/* Upload Dropzone & Staging Queue */}
      <div className="border border-[#242424] bg-[#0D0D0D] p-6">
        <div
          onDragOver={(event) => {
            event.preventDefault();
            setDragActive(true);
          }}
          onDragLeave={() => setDragActive(false)}
          onDrop={(event) => {
            event.preventDefault();
            setDragActive(false);
            stageFileList(event.dataTransfer.files);
          }}
          className={`flex flex-col items-center justify-center border border-dashed px-6 py-10 text-center transition-colors ${
            dragActive
              ? 'border-[#F5F5F5] bg-[#151515]'
              : 'border-[#333333] bg-[#0A0A0A] hover:border-[#555555]'
          }`}
        >
          <Upload className="h-5 w-5 text-[#CCCCCC]" aria-hidden="true" />
          <p className="mt-4 font-display text-base font-medium text-[#F5F5F5]">
            Drag and drop images here, or browse from device
          </p>
          <p className="mt-1.5 text-xs text-[#888888]">
            Supports JPEG, PNG, WebP, and AVIF · Up to 10 images per batch · 10 MB max per file · 25 MB max batch
          </p>

          <div className="mt-5 flex flex-wrap items-center justify-center gap-3">
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex min-h-[42px] items-center gap-2 bg-[#F5F5F5] px-5 py-2.5 text-xs font-semibold tracking-[0.14em] text-[#0A0A0A] uppercase whitespace-nowrap transition-opacity hover:opacity-90"
            >
              <Upload className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Choose Images</span>
            </button>
          </div>

          <input
            ref={fileInputRef}
            id="media-library-file-input"
            type="file"
            multiple
            accept="image/jpeg,image/png,image/webp,image/avif"
            onChange={(event) => {
              stageFileList(event.target.files);
              event.target.value = '';
            }}
            aria-label="Choose images to upload"
            className="sr-only"
          />
        </div>

        {/* Upload Metadata Controls & Preview Queue */}
        {stagedFiles.length > 0 ? (
          <div className="mt-6 border-t border-[#222222] pt-6">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <p className="font-mono text-xs tracking-[0.14em] text-[#F5F5F5] uppercase">
                Preview Before Upload ({stagedFiles.length})
              </p>
              <button
                type="button"
                onClick={() => {
                  stagedFiles.forEach((entry) => URL.revokeObjectURL(entry.previewUrl));
                  setStagedFiles([]);
                }}
                className="text-xs text-[#888888] hover:text-[#F5F5F5]"
              >
                Clear Queue
              </button>
            </div>

            <div className="mt-5 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <div>
                <label
                  htmlFor="upload-category"
                  className="block font-mono text-[11px] tracking-[0.12em] text-[#AAAAAA] uppercase"
                >
                  Category
                </label>
                <select
                  id="upload-category"
                  value={uploadCategory}
                  onChange={(event) => setUploadCategory(event.target.value as MediaCategory)}
                  className="mt-2 h-10 w-full border border-[#2A2A2A] bg-[#0A0A0A] px-3 text-xs text-[#F5F5F5] focus:border-[#F5F5F5] focus:outline-none"
                >
                  {MEDIA_CATEGORIES.map((category) => (
                    <option key={category} value={category} className="bg-[#0A0A0A]">
                      {category}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label
                  htmlFor="upload-subfolder"
                  className="block font-mono text-[11px] tracking-[0.12em] text-[#AAAAAA] uppercase"
                >
                  Subfolder (Optional)
                </label>
                <input
                  id="upload-subfolder"
                  type="text"
                  value={uploadSubfolder}
                  onChange={(event) => setUploadSubfolder(event.target.value)}
                  placeholder="e.g. spring-2027"
                  className="mt-2 h-10 w-full border border-[#2A2A2A] bg-[#0A0A0A] px-3 text-xs text-[#F5F5F5] placeholder:text-[#5E5E5E] focus:border-[#F5F5F5] focus:outline-none"
                />
              </div>

              <div>
                <label
                  htmlFor="upload-assoc-type"
                  className="block font-mono text-[11px] tracking-[0.12em] text-[#AAAAAA] uppercase"
                >
                  Link To Section
                </label>
                <select
                  id="upload-assoc-type"
                  value={associatedType}
                  onChange={(event) => {
                    setAssociatedType(event.target.value as AssociatedEntityType);
                    setAssociatedId('');
                  }}
                  className="mt-2 h-10 w-full border border-[#2A2A2A] bg-[#0A0A0A] px-3 text-xs text-[#F5F5F5] focus:border-[#F5F5F5] focus:outline-none"
                >
                  <option value="none" className="bg-[#0A0A0A]">
                    Unassigned
                  </option>
                  <option value="artist" className="bg-[#0A0A0A]">
                    Artist Profile
                  </option>
                  <option value="release" className="bg-[#0A0A0A]">
                    Music Release
                  </option>
                  <option value="event" className="bg-[#0A0A0A]">
                    Event / Poster
                  </option>
                  <option value="homepage" className="bg-[#0A0A0A]">
                    Homepage Banner
                  </option>
                  <option value="about" className="bg-[#0A0A0A]">
                    About Page
                  </option>
                  <option value="promo" className="bg-[#0A0A0A]">
                    Promotional Graphic
                  </option>
                </select>
              </div>

              <div>
                <label
                  htmlFor="upload-assoc-id"
                  className="block font-mono text-[11px] tracking-[0.12em] text-[#AAAAAA] uppercase"
                >
                  Target Record
                </label>
                {associatedOptions.length > 0 ? (
                  <select
                    id="upload-assoc-id"
                    value={associatedId}
                    onChange={(event) => setAssociatedId(event.target.value)}
                    className="mt-2 h-10 w-full border border-[#2A2A2A] bg-[#0A0A0A] px-3 text-xs text-[#F5F5F5] focus:border-[#F5F5F5] focus:outline-none"
                  >
                    <option value="" className="bg-[#0A0A0A]">
                      Select record...
                    </option>
                    {associatedOptions.map((opt) => (
                      <option key={opt.id} value={opt.id} className="bg-[#0A0A0A]">
                        {opt.label}
                      </option>
                    ))}
                  </select>
                ) : (
                  <input
                    id="upload-assoc-id"
                    type="text"
                    value={associatedId}
                    onChange={(event) => setAssociatedId(event.target.value)}
                    placeholder="Optional reference ID"
                    className="mt-2 h-10 w-full border border-[#2A2A2A] bg-[#0A0A0A] px-3 text-xs text-[#F5F5F5] placeholder:text-[#5E5E5E] focus:border-[#F5F5F5] focus:outline-none"
                  />
                )}
              </div>
            </div>

            {/* Staged Image Preview Grid */}
            <div className="mt-6 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {stagedFiles.map((entry) => (
                <div
                  key={entry.id}
                  className="flex gap-3 border border-[#262626] bg-[#0A0A0A] p-3"
                >
                  <div className="h-20 w-20 shrink-0 overflow-hidden border border-[#222222] bg-[#111111]">
                    <img
                      src={entry.previewUrl}
                      alt={`Preview of ${entry.file.name}`}
                      className="h-full w-full object-cover"
                    />
                  </div>
                  <div className="flex flex-1 flex-col justify-between min-w-0">
                    <div>
                      <input
                        type="text"
                        value={entry.displayName}
                        onChange={(event) =>
                          setStagedFiles((prev) =>
                            prev.map((item) =>
                              item.id === entry.id
                                ? { ...item, displayName: event.target.value }
                                : item
                            )
                          )
                        }
                        aria-label={`Display name for ${entry.file.name}`}
                        className="h-8 w-full border border-[#262626] bg-[#0F0F0F] px-2 text-xs text-[#F5F5F5] focus:border-[#F5F5F5] focus:outline-none"
                      />
                      <p className="mt-1 truncate font-mono text-[10px] text-[#888888]">
                        {entry.width && entry.height
                          ? `${entry.width}×${entry.height} px · `
                          : ''}
                        {formatFileSize(entry.file.size)}
                      </p>
                      {entry.dimensionError ? (
                        <p className="mt-1 text-[10px] text-[#F5F5F5] underline underline-offset-2">
                          {entry.dimensionError}
                        </p>
                      ) : entry.dimensionWarning ? (
                        <p className="mt-1 text-[10px] text-[#AAAAAA]">
                          {entry.dimensionWarning}
                        </p>
                      ) : null}
                    </div>
                    <div className="mt-2 flex items-center gap-3">
                      <button
                        type="button"
                        onClick={() => setCropTargetId(entry.id)}
                        className="inline-flex items-center gap-1 font-mono text-[10px] uppercase tracking-[0.12em] text-[#CCCCCC] hover:text-[#F5F5F5]"
                      >
                        <Crop className="h-3 w-3" aria-hidden="true" />
                        <span>Crop</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleRemoveStaged(entry.id)}
                        className="font-mono text-[10px] uppercase tracking-[0.12em] text-[#888888] hover:text-[#F5F5F5]"
                      >
                        Remove
                      </button>
                    </div>
                  </div>
                </div>
              ))}
            </div>

            <div className="mt-6 flex items-center justify-end gap-3">
              <button
                type="button"
                disabled={uploading || hasDimensionBlockingError}
                onClick={handleUploadSubmit}
                className="inline-flex min-h-[44px] items-center gap-2 bg-[#F5F5F5] px-6 py-2.5 text-xs font-semibold tracking-[0.14em] text-[#0A0A0A] uppercase transition-opacity hover:opacity-90 disabled:opacity-40"
              >
                <Upload className="h-3.5 w-3.5" aria-hidden="true" />
                <span>
                  {uploading
                    ? 'Uploading...'
                    : `Upload ${stagedFiles.length} ${stagedFiles.length === 1 ? 'Image' : 'Images'}`}
                </span>
              </button>
            </div>
          </div>
        ) : null}

        {uploadNotice ? (
          <p role="status" className="mt-4 text-xs text-[#E5E5E5]">
            {uploadNotice}
          </p>
        ) : null}
        {uploadError ? (
          <p role="alert" className="mt-4 text-xs text-[#F5F5F5] underline underline-offset-4">
            {uploadError}
          </p>
        ) : null}
      </div>

      {/* Browse Filters */}
      <div className="space-y-4">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
          <div
            role="group"
            aria-label="Filter media by category"
            className="flex flex-wrap gap-1.5"
          >
            {(['All', ...MEDIA_CATEGORIES] as const).map((cat) => {
              const active = filterCategory === cat;
              return (
                <button
                  key={cat}
                  type="button"
                  onClick={() => setFilterCategory(cat)}
                  aria-pressed={active}
                  className={`min-h-[36px] px-3 py-1.5 text-[11px] font-medium tracking-[0.11em] uppercase whitespace-nowrap transition-colors ${
                    active
                      ? 'bg-[#F5F5F5] text-[#0A0A0A]'
                      : 'border border-[#242424] bg-[#0D0D0D] text-[#999999] hover:text-[#F5F5F5]'
                  }`}
                >
                  {cat}
                </button>
              );
            })}
          </div>

          <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
            <div className="relative">
              <Folder
                className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#777777]"
                aria-hidden="true"
              />
              <select
                aria-label="Filter by folder"
                value={filterFolder}
                onChange={(event) => setFilterFolder(event.target.value)}
                className="h-10 border border-[#262626] bg-[#0D0D0D] pl-9 pr-4 font-mono text-xs text-[#F5F5F5] focus:border-[#F5F5F5] focus:outline-none"
              >
                <option value="All" className="bg-[#0A0A0A]">
                  All Folders
                </option>
                {availableFolders.map((folder) => (
                  <option key={folder} value={folder} className="bg-[#0A0A0A]">
                    {folder}
                  </option>
                ))}
              </select>
            </div>

            <div className="relative sm:w-64">
              <label htmlFor="media-library-search" className="sr-only">
                Search uploaded media
              </label>
              <Search
                className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#777777]"
                aria-hidden="true"
              />
              <input
                id="media-library-search"
                type="search"
                value={searchQuery}
                onChange={(event) => setSearchQuery(event.target.value)}
                placeholder="Search name, file ID, folder..."
                className="h-10 w-full border border-[#262626] bg-[#0D0D0D] pl-9 pr-3 text-xs text-[#F5F5F5] placeholder:text-[#666666] focus:border-[#F5F5F5] focus:outline-none"
              />
            </div>
          </div>
        </div>

        {/* Media Grid + Optional Side Inspector */}
        <div className="grid grid-cols-1 gap-8 xl:grid-cols-12">
          <div className={selectedItem ? 'xl:col-span-8' : 'xl:col-span-12'}>
            {filteredItems.length > 0 ? (
              <div
                className={`grid grid-cols-1 gap-5 sm:grid-cols-2 ${
                  selectedItem ? 'lg:grid-cols-3' : 'lg:grid-cols-4'
                }`}
              >
                {filteredItems.map((item) => {
                  const isActive = item.id === selectedItemId;
                  return (
                    <article
                      key={item.id}
                      className={`flex flex-col border transition-colors ${
                        isActive
                          ? 'border-[#F5F5F5] bg-[#141414]'
                          : 'border-[#222222] bg-[#0E0E0E] hover:border-[#3D3D3D]'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => setSelectedItemId(item.id)}
                        aria-label={`Inspect ${item.displayName}`}
                        className="aspect-square w-full overflow-hidden bg-[#0A0A0A]"
                      >
                        <img
                          src={buildThumbnailUrl(item.thumbnailUrl || item.url)}
                          alt={item.displayName}
                          loading="lazy"
                          referrerPolicy="no-referrer"
                          className="h-full w-full object-cover transition-transform duration-300 hover:scale-[1.03]"
                        />
                      </button>

                      <div className="flex flex-1 flex-col justify-between p-4">
                        <div>
                          <p className="truncate font-display text-sm font-medium text-[#F5F5F5]">
                            {item.displayName}
                          </p>
                          <p className="mt-1 truncate text-xs text-[#888888]">{item.category}</p>
                          <p className="mt-1 font-mono text-[11px] tabular-nums text-[#777777]">
                            {item.width > 0 ? `${item.width}×${item.height}` : '—'} ·{' '}
                            {formatFileSize(item.fileSize)}
                          </p>
                        </div>

                        <div className="mt-4 flex items-center justify-between gap-2 border-t border-[#1D1D1D] pt-3 text-[11px]">
                          <button
                            type="button"
                            onClick={() => setSelectedItemId(item.id)}
                            className="font-mono tracking-[0.1em] text-[#F5F5F5] uppercase hover:opacity-75"
                          >
                            Details
                          </button>

                          <button
                            type="button"
                            onClick={() => handleCopyUrl(item)}
                            className="inline-flex items-center gap-1 font-mono text-[#999999] hover:text-[#F5F5F5]"
                          >
                            {copiedId === item.id ? (
                              <>
                                <Check className="h-3 w-3" aria-hidden="true" />
                                <span>Copied</span>
                              </>
                            ) : (
                              <>
                                <Copy className="h-3 w-3" aria-hidden="true" />
                                <span>Copy URL</span>
                              </>
                            )}
                          </button>
                        </div>
                      </div>
                    </article>
                  );
                })}
              </div>
            ) : (
              <div className="border border-[#222222] bg-[#0D0D0D] p-12 text-center">
                <p className="font-display text-base text-[#F5F5F5]">No media assets found.</p>
                <p className="mt-1 text-xs text-[#888888]">
                  Upload new imagery above or reset your category and search filters.
                </p>
                <button
                  type="button"
                  onClick={() => {
                    setFilterCategory('All');
                    setFilterFolder('All');
                    setSearchQuery('');
                  }}
                  className="mt-4 border border-[#2E2E2E] px-4 py-2 text-xs uppercase tracking-[0.12em] text-[#F5F5F5] hover:border-[#F5F5F5]"
                >
                  Reset Filters
                </button>
              </div>
            )}
          </div>

          {/* Image Details & Metadata Inspector Panel */}
          {selectedItem ? (
            <aside
              aria-label="Image details and metadata"
              className="xl:col-span-4 border border-[#2A2A2A] bg-[#0F0F0F] p-6 self-start"
            >
              <div className="flex items-start justify-between gap-3 border-b border-[#222222] pb-4">
                <div>
                  <p className="font-mono text-[10px] tracking-[0.16em] text-[#888888] uppercase">
                    Asset Inspector
                  </p>
                  <h2 className="mt-1 font-display text-lg font-medium text-[#F5F5F5]">
                    {selectedItem.displayName}
                  </h2>
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedItemId(null)}
                  aria-label="Close asset inspector"
                  className="inline-flex h-9 w-9 items-center justify-center border border-[#2A2A2A] text-[#F5F5F5] hover:border-[#F5F5F5]"
                >
                  <X className="h-4 w-4" aria-hidden="true" />
                </button>
              </div>

              <div className="mt-5 aspect-[4/3] w-full overflow-hidden border border-[#222222] bg-[#0A0A0A]">
                <img
                  src={selectedItem.url}
                  alt={selectedItem.displayName}
                  referrerPolicy="no-referrer"
                  className="h-full w-full object-contain"
                />
              </div>

              {/* Action Row: Copy URL, Replace, Delete */}
              <div className="mt-5 grid grid-cols-3 gap-2">
                <button
                  type="button"
                  onClick={() => handleCopyUrl(selectedItem)}
                  className="inline-flex min-h-[38px] items-center justify-center gap-1.5 border border-[#2E2E2E] px-2.5 py-2 text-[11px] font-medium tracking-[0.1em] text-[#F5F5F5] uppercase hover:border-[#F5F5F5]"
                >
                  {copiedId === selectedItem.id ? (
                    <>
                      <Check className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Copied</span>
                    </>
                  ) : (
                    <>
                      <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Copy URL</span>
                    </>
                  )}
                </button>

                <button
                  type="button"
                  disabled={!canReplaceMedia || replacing}
                  title={
                    canReplaceMedia
                      ? 'Replace media image file'
                      : 'Admin or Super Admin role required to replace shared media files'
                  }
                  onClick={() => replaceInputRef.current?.click()}
                  className="inline-flex min-h-[38px] items-center justify-center gap-1.5 border border-[#2E2E2E] px-2.5 py-2 text-[11px] font-medium tracking-[0.1em] text-[#F5F5F5] uppercase hover:border-[#F5F5F5] disabled:cursor-not-allowed disabled:opacity-40"
                >
                  <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{replacing ? 'Replacing' : 'Replace'}</span>
                </button>

                <button
                  type="button"
                  disabled={!canDeleteMedia}
                  title={
                    canDeleteMedia
                      ? 'Delete media record'
                      : 'Admin or Super Admin role required to delete media records'
                  }
                  onClick={() => {
                    setConfirmDeleteItem(selectedItem);
                    setDeleteRemoteAsset(false);
                  }}
                  className="inline-flex min-h-[38px] items-center justify-center gap-1.5 border border-[#2E2E2E] px-2.5 py-2 text-[11px] font-medium tracking-[0.1em] text-[#CCCCCC] uppercase hover:border-[#F5F5F5] hover:text-[#F5F5F5] disabled:cursor-not-allowed disabled:opacity-40"
                >
                  <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Delete</span>
                </button>
              </div>

              <input
                ref={replaceInputRef}
                type="file"
                accept="image/jpeg,image/png,image/webp,image/avif"
                onChange={handleReplaceImage}
                aria-label={`Replace image binary for ${selectedItem.displayName}`}
                className="sr-only"
              />

              {inspectorNotice ? (
                <p role="status" className="mt-4 text-xs text-[#E5E5E5]">
                  {inspectorNotice}
                </p>
              ) : null}

              {/* Edit Metadata Form */}
              <form
                onSubmit={handleSaveMetadata}
                className="mt-6 space-y-4 border-t border-[#222222] pt-5"
              >
                <div>
                  <label
                    htmlFor="inspector-display-name"
                    className="block font-mono text-[10px] tracking-[0.14em] text-[#999999] uppercase"
                  >
                    Display Name
                  </label>
                  <input
                    id="inspector-display-name"
                    type="text"
                    value={editDisplayName}
                    onChange={(event) => setEditDisplayName(event.target.value)}
                    className="mt-1.5 h-9 w-full border border-[#2A2A2A] bg-[#0A0A0A] px-3 text-xs text-[#F5F5F5] focus:border-[#F5F5F5] focus:outline-none"
                  />
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label
                      htmlFor="inspector-category"
                      className="block font-mono text-[10px] tracking-[0.14em] text-[#999999] uppercase"
                    >
                      Category
                    </label>
                    <select
                      id="inspector-category"
                      value={editCategory}
                      onChange={(event) => setEditCategory(event.target.value as MediaCategory)}
                      className="mt-1.5 h-9 w-full border border-[#2A2A2A] bg-[#0A0A0A] px-2.5 text-xs text-[#F5F5F5] focus:border-[#F5F5F5] focus:outline-none"
                    >
                      {MEDIA_CATEGORIES.map((category) => (
                        <option key={category} value={category} className="bg-[#0A0A0A]">
                          {category}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label
                      htmlFor="inspector-subfolder"
                      className="block font-mono text-[10px] tracking-[0.14em] text-[#999999] uppercase"
                    >
                      Subfolder
                    </label>
                    <input
                      id="inspector-subfolder"
                      type="text"
                      value={editSubfolder}
                      onChange={(event) => setEditSubfolder(event.target.value)}
                      placeholder="optional"
                      className="mt-1.5 h-9 w-full border border-[#2A2A2A] bg-[#0A0A0A] px-2.5 text-xs text-[#F5F5F5] focus:border-[#F5F5F5] focus:outline-none"
                    />
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={savingMeta}
                  className="inline-flex h-9 items-center bg-[#F5F5F5] px-4 text-[11px] font-semibold tracking-[0.14em] text-[#0A0A0A] uppercase hover:opacity-90 disabled:opacity-50"
                >
                  {savingMeta ? 'Saving...' : 'Save Metadata'}
                </button>
              </form>

              {/* Complete Metadata Schema Readout */}
              <dl className="mt-6 divide-y divide-[#1D1D1D] border-t border-[#222222] text-xs">
                <div className="flex justify-between gap-3 py-2.5">
                  <dt className="text-[#888888]">File ID</dt>
                  <dd className="truncate font-mono text-[#F5F5F5]">{selectedItem.imagekitFileId}</dd>
                </div>
                <div className="flex justify-between gap-3 py-2.5">
                  <dt className="text-[#888888]">Original File</dt>
                  <dd className="truncate font-mono text-[#CCCCCC]">
                    {selectedItem.originalFilename}
                  </dd>
                </div>
                <div className="flex justify-between gap-3 py-2.5">
                  <dt className="text-[#888888]">Folder</dt>
                  <dd className="truncate font-mono text-[#CCCCCC]">{selectedItem.folder}</dd>
                </div>
                <div className="flex justify-between gap-3 py-2.5">
                  <dt className="text-[#888888]">Type &amp; Size</dt>
                  <dd className="font-mono tabular-nums text-[#CCCCCC]">
                    {selectedItem.fileType} · {formatFileSize(selectedItem.fileSize)}
                  </dd>
                </div>
                <div className="flex justify-between gap-3 py-2.5">
                  <dt className="text-[#888888]">Dimensions</dt>
                  <dd className="font-mono tabular-nums text-[#CCCCCC]">
                    {selectedItem.width > 0
                      ? `${selectedItem.width} × ${selectedItem.height} px`
                      : 'Detected on CDN'}
                  </dd>
                </div>
                <div className="flex justify-between gap-3 py-2.5">
                  <dt className="text-[#888888]">Associated</dt>
                  <dd className="font-mono text-[#CCCCCC]">
                    {selectedItem.associatedEntityType === 'none'
                      ? 'Unassigned'
                      : `${selectedItem.associatedEntityType}${selectedItem.associatedEntityId ? ` · ${selectedItem.associatedEntityId}` : ''}`}
                  </dd>
                </div>
                <div className="flex justify-between gap-3 py-2.5">
                  <dt className="text-[#888888]">Uploaded By</dt>
                  <dd className="text-[#CCCCCC]">{selectedItem.uploadedBy}</dd>
                </div>
                <div className="flex justify-between gap-3 py-2.5">
                  <dt className="text-[#888888]">Uploaded At</dt>
                  <dd className="font-mono tabular-nums text-[#CCCCCC]">
                    {new Date(selectedItem.uploadedAt).toLocaleDateString('en-IN', {
                      year: 'numeric',
                      month: 'short',
                      day: 'numeric',
                    })}
                  </dd>
                </div>
                <div className="py-2.5">
                  <dt className="text-[#888888]">Image URL</dt>
                  <dd className="mt-1 break-all font-mono text-[11px] text-[#AAAAAA]">
                    {selectedItem.url}
                  </dd>
                </div>
              </dl>
            </aside>
          ) : null}
        </div>
      </div>

      {/* Delete Confirmation Dialog */}
      {confirmDeleteItem ? (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="confirm-delete-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/85 p-4"
          onClick={() => setConfirmDeleteItem(null)}
        >
          <div
            className="w-full max-w-md border border-[#333333] bg-[#0F0F0F] p-6"
            onClick={(event) => event.stopPropagation()}
          >
            <p className="font-mono text-[11px] tracking-[0.16em] text-[#888888] uppercase">
              Confirm Removal
            </p>
            <h3 id="confirm-delete-title" className="mt-2 font-display text-xl text-[#F5F5F5]">
              Delete &ldquo;{confirmDeleteItem.displayName}&rdquo;?
            </h3>
            <p className="mt-3 text-sm leading-relaxed text-[#AAAAAA]">
              This removes the media record from CHENAB Media Library and unlinks it from any CMS
              sections referencing it. By default, remote ImageKit assets are NOT automatically
              deleted.
            </p>

            {confirmDeleteItem.storageProvider === 'imagekit' ? (
              <label className="mt-4 flex items-start gap-2.5 border border-[#242424] bg-[#0A0A0A] p-3 text-xs text-[#CCCCCC] cursor-pointer">
                <input
                  type="checkbox"
                  checked={deleteRemoteAsset}
                  onChange={(event) => setDeleteRemoteAsset(event.target.checked)}
                  className="mt-0.5 h-4 w-4 accent-[#F5F5F5]"
                />
                <span>Also permanently delete the source file from ImageKit storage</span>
              </label>
            ) : null}

            <div className="mt-6 flex items-center justify-end gap-3">
              <button
                type="button"
                onClick={() => setConfirmDeleteItem(null)}
                className="min-h-[40px] border border-[#2E2E2E] px-4 py-2 text-xs uppercase tracking-[0.12em] text-[#F5F5F5] hover:border-[#F5F5F5]"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={deleting}
                onClick={handleConfirmDelete}
                className="min-h-[40px] bg-[#F5F5F5] px-5 py-2 text-xs font-semibold uppercase tracking-[0.12em] text-[#0A0A0A] hover:opacity-90 disabled:opacity-50"
              >
                {deleting ? 'Deleting...' : 'Confirm Delete'}
              </button>
            </div>
          </div>
        </div>
      ) : null}

      <ImageCropModal
        open={Boolean(cropTarget)}
        file={cropTarget?.file ?? null}
        initialPreset={activePreset}
        onConfirm={handleConfirmCrop}
        onClose={() => setCropTargetId(null)}
      />
    </div>
  );
}
