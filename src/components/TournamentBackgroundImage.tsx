interface TournamentBackgroundImageProps {
  src: string;
  testId?: string;
}

export function TournamentBackgroundImage({ src, testId }: TournamentBackgroundImageProps) {
  return (
    <div className="absolute inset-0 overflow-hidden bg-slate-950" aria-hidden="true">
      <img src={src} alt="" className="absolute inset-0 w-full h-full object-cover blur-xl scale-110 opacity-50" />
      <img
        src={src}
        alt=""
        data-testid={testId}
        className="absolute inset-0 w-full h-full object-contain object-center"
      />
    </div>
  );
}
