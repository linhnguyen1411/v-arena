import React, { useEffect, useRef } from 'react';
import { loadGoogleIdentityScript } from '../utils/googleIdentity.ts';

interface GoogleSignInButtonProps {
  clientId: string;
  onCredential: (credential: string) => void;
  onError: (message: string) => void;
}

export const GoogleSignInButton: React.FC<GoogleSignInButtonProps> = ({
  clientId,
  onCredential,
  onError,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const credentialRef = useRef(onCredential);
  const errorRef = useRef(onError);
  credentialRef.current = onCredential;
  errorRef.current = onError;

  useEffect(() => {
    let cancelled = false;
    if (!clientId) return;
    loadGoogleIdentityScript()
      .then((google) => {
        if (cancelled || !containerRef.current) return;
        google.accounts.id.initialize({
          client_id: clientId,
          callback: (response: { credential?: string }) => {
            if (response?.credential) credentialRef.current(response.credential);
            else errorRef.current('Không nhận được thông tin đăng nhập Google.');
          },
        });
        containerRef.current.innerHTML = '';
        google.accounts.id.renderButton(containerRef.current, {
          theme: 'outline',
          size: 'large',
          text: 'signin_with',
          shape: 'pill',
          width: 280,
        });
      })
      .catch(() => {
        if (!cancelled) {
          errorRef.current(
            'Không tải được nút đăng nhập Google. Vui lòng đăng nhập bằng số điện thoại và mật khẩu.'
          );
        }
      });
    return () => {
      cancelled = true;
    };
  }, [clientId]);

  return <div ref={containerRef} className="flex justify-center min-h-[44px]" data-testid="referee-google-button" />;
};
