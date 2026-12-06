/** "Audio for 120 words came along; 3 files could not be used." after an Anki import. */
export function AudioImportNote({ params }: { params: URLSearchParams }) {
  if (!params.has('audio')) return null;
  const stored = Number(params.get('audio')) || 0;
  const skipped = Number(params.get('audioSkipped')) || 0;
  return (
    <span className="mt-1 block text-sm text-slate-700">
      {stored ? `Audio came along: ${stored} ${stored === 1 ? 'recording' : 'recordings'}.` : 'No audio could be used.'}
      {skipped > 0 && ` ${skipped} ${skipped === 1 ? 'file was' : 'files were'} skipped (missing, too large or not audio); those words use the device voice.`}
    </span>
  );
}
