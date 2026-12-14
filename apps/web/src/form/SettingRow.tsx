import { type ReactNode, useId } from "react";
import { Toggle } from "./Toggle";
import "./SettingRow.css";

type Props = {
  label: string;
  hint: ReactNode;
  checked: boolean;
  disabled?: boolean;
  onChange: (checked: boolean) => void;
};

/**
 * トグルで選ぶ設定 1 つ分: 左に名前と説明、右端にトグル。
 * 説明がトグルの下まで伸びないよう、左の列に収める。「設定」のポップアップと、待機画面の「Discord 設定」で使う
 */
export function SettingRow({
  label,
  hint,
  checked,
  disabled,
  onChange,
}: Props) {
  const labelId = useId();
  return (
    <div className="setting-row">
      <div className="setting-text">
        <span id={labelId} className="setting-label">
          {label}
        </span>
        <p className="hint">{hint}</p>
      </div>
      <Toggle
        checked={checked}
        labelledBy={labelId}
        disabled={disabled}
        onChange={onChange}
      />
    </div>
  );
}
