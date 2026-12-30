/**
 * Nome do arquivo de cada custom, na ordem das imagens. Duas fotos com o mesmo nome
 * ganham número, senão uma sobrescreveria a outra ao salvar ou compartilhar.
 */
export function customFileNames(names: string[]): string[] {
  const seen = new Map<string, number>();
  return names.map((name) => {
    const key = name.toLowerCase(); // há pastas do celular que não diferenciam maiúsculas
    const count = (seen.get(key) ?? 0) + 1;
    seen.set(key, count);
    return `${name}_custom${count > 1 ? `_${count}` : ""}.png`;
  });
}
