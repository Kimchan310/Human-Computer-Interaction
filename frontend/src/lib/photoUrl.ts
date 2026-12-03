/** 사진 id → object URL. 한 번 받은 사진은 페이지를 떠날 때까지 다시 받지 않는다. */
import { useEffect, useState } from 'react';
import { photoBlob } from '../api/photos';

const cache = new Map<string, Promise<string>>();

function load(id: string, size: 'thumb' | 'full'): Promise<string> {
  const key = `${id}:${size}`;
  let p = cache.get(key);
  if (!p) {
    p = photoBlob(id, size).then((b) => URL.createObjectURL(b));
    p.catch(() => cache.delete(key)); // 실패하면 다음에 다시 시도
    cache.set(key, p);
  }
  return p;
}

export function usePhotoUrl(id: string, size: 'thumb' | 'full' = 'thumb'): string | null {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    setUrl(null);
    load(id, size).then((u) => alive && setUrl(u), () => {});
    return () => {
      alive = false;
    };
  }, [id, size]);
  return url;
}
