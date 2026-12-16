// The device line of a contract's overview: a colour dot + the full product name.
// The colour is the bound device's; before a device is bound, the colour of the
// variant the contract was sold with. Shared by the contract, draft and saving panels.

import { useQuery } from '@tanstack/react-query';
import { apiClient } from '../../lib/api';
import { ColorSwatch } from '../../components/ColorAutocomplete';

type ColorRow = { master_color_hex: string | null; master_color_name_en: string | null };

export function useContractDeviceColor(deviceId: number | null, variantId: number | null) {
  const { data: asset } = useQuery({
    queryKey: ['asset-color', deviceId],
    queryFn: () => apiClient.get<(ColorRow & { physical_color: string | null })[]>(
      `/v_assets?asset_id=eq.${deviceId}&select=physical_color,master_color_hex,master_color_name_en&limit=1`,
    ).then(rows => rows[0] ?? null),
    enabled: deviceId != null,
    staleTime: 30 * 1000,
  });
  const { data: variant } = useQuery({
    queryKey: ['variant-color', variantId],
    queryFn: () => apiClient.get<(ColorRow & { manufacturer_color: string | null })[]>(
      `/v_product_variant_list?variant_id=eq.${variantId}&select=manufacturer_color,master_color_hex,master_color_name_en&limit=1`,
    ).then(rows => rows[0] ?? null),
    enabled: deviceId == null && variantId != null,
    staleTime: 5 * 60 * 1000,
  });
  if (deviceId != null) {
    if (!asset?.physical_color || !(asset.master_color_hex || asset.master_color_name_en)) return null;
    return {
      hex: asset.master_color_hex,
      title: [asset.physical_color, asset.master_color_name_en].filter(Boolean).join(' · '),
    };
  }
  if (!variant?.master_color_hex) return null;
  return {
    hex: variant.master_color_hex,
    title: [variant.manufacturer_color, variant.master_color_name_en].filter(Boolean).join(' · '),
  };
}

export function ContractDeviceName({ deviceId, variantId, name, className = 'text-sm' }: {
  deviceId: number | null;
  variantId: number | null;
  name: string;
  className?: string;
}) {
  const color = useContractDeviceColor(deviceId, variantId);
  return (
    // The dot inline before the name, on its baseline (ColorSwatch `cap`): it covers
    // the first capital exactly and stays on the first line when the name wraps.
    <div className={`min-w-0 break-words ${className}`}>
      {color && <ColorSwatch size="cap" hex={color.hex} title={color.title} />}
      {name}
    </div>
  );
}
