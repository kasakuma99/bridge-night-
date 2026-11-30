/* Pieces shared by the solo round and Versus. */
import { useState } from "react";
import { CAT_LABEL, formatShort, formatUsd, type PriceCat } from "./logic";
import { ITEM_IMAGES } from "./images";

export function ItemCard({ item, index, total }: { item: { id: string; emoji: string; name: string; detail: string; cat: PriceCat }; index: number; total: number }) {
  const img = ITEM_IMAGES[item.id];
  const [broken, setBroken] = useState<string | null>(null);
  const showImg = img && broken !== item.id;
  return (
    <>
      <div className="arc-tv-top">
        <span className="arc-kicker">
          Item {index + 1} of {total}
        </span>
        <span className={"arc-tv-chip arc-pc-chip is-" + item.cat}>{CAT_LABEL[item.cat]}</span>
      </div>
      <div className="arc-pc-item">
        {showImg ? (
          <figure className="arc-pc-photo">
            <span className="arc-pc-frame">
              <img key={item.id} src={img.src} alt="" width={img.w} height={img.h} decoding="async" onError={() => setBroken(item.id)} />
            </span>
            <figcaption>
              <a href={img.page} target="_blank" rel="noreferrer noopener">
                {img.credit}
              </a>
            </figcaption>
          </figure>
        ) : (
          <span className="arc-pc-emoji" aria-hidden>
            {item.emoji}
          </span>
        )}
        <h2 className={"arc-big arc-pc-name" + (item.name.length > 28 ? " sm" : "")}>{item.name}</h2>
        <p className="arc-pc-detail">{item.detail}</p>
      </div>
    </>
  );
}

/** The real price, big. */
export function PriceReveal({ price }: { price: number }) {
  const short = formatShort(price);
  return (
    <p className="arc-pc-price">
      <span className="arc-tv-label">Price</span>
      <b className="num">{formatUsd(price)}</b>
      {short !== formatUsd(price) && <small>{short}</small>}
    </p>
  );
}

