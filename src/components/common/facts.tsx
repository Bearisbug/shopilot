/**
 * 并排的几项短事实（页头标题下、列表行第二行）：每项一个词组，用间距隔开，不用中点和竖线；
 * 放不下时整项换行，不会把一个字单独甩到下一行。空值自动略去。
 */
export function Facts({ items }: { items: Array<string | false | null | undefined> }) {
  return (
    <span className="flex flex-wrap gap-x-3 gap-y-0.5">
      {items.filter(Boolean).map((item) => (
        <span key={item as string}>{item}</span>
      ))}
    </span>
  );
}
