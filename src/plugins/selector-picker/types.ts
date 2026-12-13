export type SelectorPickerConfig = {
  enabled: boolean;
  /** List the element's CSS styles under its selector in the tooltip */
  showStyles: boolean;
  /**
   * Properties always listed first, in this order, on every page of styles.
   * e.g. ["color", "background-color", "font-size"]
   */
  pinnedStyles: string[];
};
