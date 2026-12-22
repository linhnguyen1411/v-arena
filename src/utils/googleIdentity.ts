let scriptPromise: Promise<any> | null = null;

export function loadGoogleIdentityScript(): Promise<any> {
  const existing = (window as any).google;
  if (existing?.accounts?.id) return Promise.resolve(existing);
  if (scriptPromise) return scriptPromise;
  scriptPromise = new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = 'https://accounts.google.com/gsi/client';
    script.async = true;
    script.defer = true;
    script.id = 'google-gsi-client';
    script.onload = () => {
      const google = (window as any).google;
      if (google?.accounts?.id) resolve(google);
      else reject(new Error('Google Identity Services không sẵn sàng.'));
    };
    script.onerror = () => {
      scriptPromise = null;
      reject(new Error('Không tải được Google Identity Services.'));
    };
    document.head.appendChild(script);
  });
  return scriptPromise;
}
