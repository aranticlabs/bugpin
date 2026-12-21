import { launcherFormDisplay } from '@shared/launcher-forms';
import { Input } from '../../ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../../ui/select';
import { SettingRow, SettingRowPair } from '../../ui/setting-row';
import { clampSizeOnBlur, type LauncherFieldsProps } from './fields';
import {
  EDGE_LABELS,
  SIZE_RANGES,
  convertSize,
  describeRange,
  parseSize,
  splitPosition,
  type SizeUnit,
} from './sizing';

export function LauncherPlacementFields(props: LauncherFieldsProps) {
  const { value, onChange, disabled } = props;
  const { vertical: verticalEdge, horizontal: horizontalEdge } = splitPosition(value.position);
  const edge = value.launcherStyle === 'edge';
  const sizeUnit = value.buttonSizeUnit;
  const offsetRange = SIZE_RANGES.offset[sizeUnit];

  const handleSizeUnitChange = (nextUnit: SizeUnit) => {
    onChange({
      ...value,
      buttonSizeUnit: nextUnit,
      buttonOffsetX: convertSize(value.buttonOffsetX, 'offset', sizeUnit, nextUnit),
      buttonOffsetY: convertSize(value.buttonOffsetY, 'offset', sizeUnit, nextUnit),
      buttonIconSize: convertSize(value.buttonIconSize, 'icon', sizeUnit, nextUnit),
    });
  };

  return (
    <>
      <SettingRowPair>
        <SettingRow label="Launcher style" htmlFor="launcher-style" controlClassName="@sm:w-56">
          <Select
            value={value.launcherStyle ?? 'floating'}
            disabled={disabled}
            onValueChange={(style) =>
              onChange({
                ...value,
                launcherStyle: style === 'edge' ? 'edge' : 'floating',
                formDisplay: undefined,
              })
            }
          >
            <SelectTrigger id="launcher-style" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="floating">Floating button</SelectItem>
              <SelectItem value="edge">Edge tab</SelectItem>
            </SelectContent>
          </Select>
        </SettingRow>
        <SettingRow
          label="Form shows as"
          htmlFor="form-display"
          description="Where the launcher menu and the forms open. Phones always use a bottom sheet."
          controlClassName="@sm:w-56"
        >
          <Select
            value={launcherFormDisplay(value)}
            disabled={disabled}
            onValueChange={(display) =>
              onChange({ ...value, formDisplay: display === 'drawer' ? 'drawer' : 'dialog' })
            }
          >
            <SelectTrigger id="form-display" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="dialog">Dialog</SelectItem>
              <SelectItem value="drawer">Drawer</SelectItem>
            </SelectContent>
          </Select>
        </SettingRow>
      </SettingRowPair>
      {edge ? (
        <SettingRowPair>
          <SettingRow label="Page edge" htmlFor="edge-side" controlClassName="@sm:w-56">
            <Select
              value={value.edgeSide ?? 'right'}
              disabled={disabled}
              onValueChange={(side) =>
                onChange({ ...value, edgeSide: side === 'left' ? 'left' : 'right' })
              }
            >
              <SelectTrigger id="edge-side" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="left">Left</SelectItem>
                <SelectItem value="right">Right</SelectItem>
              </SelectContent>
            </Select>
          </SettingRow>
          <SettingRow label="Vertical position" htmlFor="edge-position" controlClassName="@sm:w-56">
            <Select
              value={value.edgePosition ?? 'center'}
              disabled={disabled}
              onValueChange={(position) =>
                onChange({ ...value, edgePosition: position as typeof value.edgePosition })
              }
            >
              <SelectTrigger id="edge-position" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="upper">Upper</SelectItem>
                <SelectItem value="center">Center</SelectItem>
                <SelectItem value="lower">Lower</SelectItem>
              </SelectContent>
            </Select>
          </SettingRow>
        </SettingRowPair>
      ) : (
        <SettingRowPair>
          <SettingRow label="Button Position" htmlFor="widget-position" controlClassName="@sm:w-56">
            <Select
              value={value.position}
              onValueChange={(val) =>
                onChange({
                  ...value,
                  position: val as 'bottom-right' | 'bottom-left' | 'top-right' | 'top-left',
                })
              }
              disabled={disabled}
            >
              <SelectTrigger id="widget-position" className="w-full">
                <SelectValue placeholder="Select position" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="bottom-right">Bottom Right</SelectItem>
                <SelectItem value="bottom-left">Bottom Left</SelectItem>
                <SelectItem value="top-right">Top Right</SelectItem>
                <SelectItem value="top-left">Top Left</SelectItem>
              </SelectContent>
            </Select>
          </SettingRow>
          <SettingRow
            label="Button Shape"
            htmlFor="widget-button-shape"
            controlClassName="@sm:w-56"
          >
            <Select
              value={value.buttonShape}
              onValueChange={(val) =>
                onChange({ ...value, buttonShape: val as 'round' | 'rectangle' })
              }
              disabled={disabled}
            >
              <SelectTrigger id="widget-button-shape" className="w-full">
                <SelectValue placeholder="Select shape" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="rectangle">Rectangle</SelectItem>
                <SelectItem value="round">Round</SelectItem>
              </SelectContent>
            </Select>
          </SettingRow>
        </SettingRowPair>
      )}

      <SettingRow
        label="Size Unit"
        htmlFor="widget-size-unit"
        description={
          edge
            ? 'Used for the icon size.'
            : 'Used for the edge distance and icon size. rem scales with the root font size of the page the widget is embedded in.'
        }
        controlClassName="@sm:w-56"
      >
        <Select
          value={value.buttonSizeUnit}
          onValueChange={(val) => handleSizeUnitChange(val as SizeUnit)}
          disabled={disabled}
        >
          <SelectTrigger id="widget-size-unit" className="w-full">
            <SelectValue placeholder="Select unit" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="px">px</SelectItem>
            <SelectItem value="rem">rem</SelectItem>
          </SelectContent>
        </Select>
      </SettingRow>

      {!edge && (
        <SettingRowPair>
          <SettingRow
            label={`Distance from ${EDGE_LABELS[horizontalEdge]}`}
            htmlFor="widget-offset-x"
            description={describeRange('offset', sizeUnit)}
            controlClassName="@sm:w-56"
          >
            <Input
              id="widget-offset-x"
              type="number"
              min="0"
              max={offsetRange.max}
              step={offsetRange.step}
              value={value.buttonOffsetX}
              onChange={(e) =>
                onChange({
                  ...value,
                  buttonOffsetX: parseSize(e.target.value) ?? value.buttonOffsetX,
                })
              }
              onBlur={() => clampSizeOnBlur(props, 'buttonOffsetX', 'offset')}
              disabled={disabled}
            />
          </SettingRow>
          <SettingRow
            label={`Distance from ${EDGE_LABELS[verticalEdge]}`}
            htmlFor="widget-offset-y"
            description={describeRange('offset', sizeUnit)}
            controlClassName="@sm:w-56"
          >
            <Input
              id="widget-offset-y"
              type="number"
              min="0"
              max={offsetRange.max}
              step={offsetRange.step}
              value={value.buttonOffsetY}
              onChange={(e) =>
                onChange({
                  ...value,
                  buttonOffsetY: parseSize(e.target.value) ?? value.buttonOffsetY,
                })
              }
              onBlur={() => clampSizeOnBlur(props, 'buttonOffsetY', 'offset')}
              disabled={disabled}
            />
          </SettingRow>
        </SettingRowPair>
      )}
    </>
  );
}
