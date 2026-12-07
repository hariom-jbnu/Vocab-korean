const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** "Came along: 120 recordings and 40 pictures. 3 files were skipped …" after an Anki import. */
export function MediaImportNote({ params }: { params: URLSearchParams }) {
  if (!params.has('audio') && !params.has('pictures')) return null;
  const audio = Number(params.get('audio')) || 0;
  const pictures = Number(params.get('pictures')) || 0;
  const skipped = Number(params.get('mediaSkipped')) || 0;
  const came = [audio && count(audio, 'recording', 'recordings'), pictures && count(pictures, 'picture', 'pictures')].filter(Boolean).join(' and ');
  return (
    <span className="mt-1 block text-sm text-slate-700">
      {came ? `Came along: ${came}.` : 'No audio or pictures could be used.'}
      {skipped > 0 && ` ${count(skipped, 'file was', 'files were')} skipped (missing, too large or not audio or a picture); those words use the device voice or show no picture.`}
    </span>
  );
}
