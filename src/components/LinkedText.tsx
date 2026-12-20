const EXTERNAL_ENTITY_LINKS: Readonly<Record<string, string>> = {
  HaramBlur:
    'https://chromewebstore.google.com/detail/haramblur-blur-haram-nsfw/pbcoegikffnadpahojjhgdladmmddeji',
  'Porda AI': 'https://pordaai.com/en#download',
};

const EXTERNAL_ENTITY_PATTERN = /(HaramBlur|Porda AI)/g;

export function LinkedText({ text }: { text: string }) {
  if (!text.includes('HaramBlur') && !text.includes('Porda AI')) {
    return <>{text}</>;
  }

  const parts = text.split(EXTERNAL_ENTITY_PATTERN);

  return (
    <>
      {parts.map((part, index) => {
        const url = EXTERNAL_ENTITY_LINKS[part];
        if (!url) {
          return part;
        }
        return (
          <a
            key={`${part}-${index}`}
            href={url}
            target="_blank"
            rel="noopener noreferrer"
            onClick={(e) => e.stopPropagation()}
            className="text-accent underline decoration-accent/45 underline-offset-2 transition-colors hover:decoration-accent"
          >
            {part}
          </a>
        );
      })}
    </>
  );
}
