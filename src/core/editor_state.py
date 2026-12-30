from contextlib import contextmanager
from dataclasses import dataclass, field
from typing import Dict, List, Optional, Set, Tuple

from src.core.app_config import DEFAULT_CONFIG


ImagePlacement = Dict[str, Tuple[int, int]]

# M11: como enquadrar imagens que ainda não têm enquadramento próprio
FRAMING_MODES = {
    "auto_fit": "Auto fit",
    "intelligent": "Inteligente (rosto)",
}


@dataclass
class EditorState:
    image_list: List[str] = field(default_factory=list)
    current_image_index: Optional[int] = None
    image_states: Dict[str, ImagePlacement] = field(default_factory=dict)
    individual_bordas: Dict[str, str] = field(default_factory=dict)
    custom_borda_hex: str = "#FFFFFF"
    custom_borda_hex_individual: Dict[str, str] = field(default_factory=dict)
    selected_borda: str = "White"
    animation_type: str = "Nenhuma"
    # estilo da borda (src/core/border_styles.py); vale para customs sem animação
    border_style: str = "simples"
    # ajustes de cor por imagem (src/core/color_adjustments.py); só os não neutros
    image_adjustments: Dict[str, dict] = field(default_factory=dict)
    uploaded_links: List[str] = field(default_factory=list)
    borda_pos: Tuple[int, int] = (0, 0)
    image_dirty: Set[str] = field(default_factory=set)
    default_framing: str = "auto_fit"
    # imagens cujo enquadramento atual foi calculado automaticamente (padrão),
    # e não ajustado pelo usuário — a lista só destaca as ajustadas
    auto_framed: Set[str] = field(default_factory=set)

    @property
    def current_image_path(self) -> Optional[str]:
        if self.current_image_index is None:
            return None
        if self.current_image_index < 0 or self.current_image_index >= len(self.image_list):
            return None
        return self.image_list[self.current_image_index]

    @property
    def has_animation(self) -> bool:
        return self.animation_type != "Nenhuma"

    def resolve_border_name(self, path: Optional[str] = None) -> str:
        if path:
            return self.individual_bordas.get(path, self.selected_borda)
        return self.selected_borda

    def resolve_border_hex(self, borda_hex: Dict[str, str], path: Optional[str] = None) -> str:
        border_name = self.resolve_border_name(path)
        if border_name == "Cor Personalizada":
            if path:
                return self.custom_borda_hex_individual.get(path, self.custom_borda_hex)
            return self.custom_borda_hex
        return borda_hex.get(border_name, "#FFFFFF")

    # ── Borda: a da imagem (individual) tem prioridade sobre a global ──────

    def _look(self, path: str, borda_hex: Dict[str, str]) -> Tuple[str, str, str]:
        """O que a borda da imagem mostra. O estilo só vale sem animação."""
        style = "" if self.has_animation else self.border_style
        return self.resolve_border_hex(borda_hex, path).upper(), self.animation_type, style

    @contextmanager
    def marking_changed_looks(self, borda_hex: Dict[str, str]):
        """Marca como não exportadas só as imagens cuja borda mudou no bloco."""
        before = {path: self._look(path, borda_hex) for path in self.image_list}
        yield
        self.image_dirty.update(
            path for path, look in before.items()
            if path in self.image_list and self._look(path, borda_hex) != look
        )

    def border_custom_hex(self, path: Optional[str] = None) -> str:
        """Cor personalizada que vale para a imagem, mesmo com outra cor escolhida."""
        return self.custom_borda_hex_individual.get(path, self.custom_borda_hex)

    def set_border(self, name: str, custom_hex: Optional[str] = None, path: Optional[str] = None) -> None:
        """Muda a borda que `path` está usando: a individual, se tiver; senão, a global."""
        if path in self.individual_bordas:
            self.set_individual_border(path, name, custom_hex)
            return
        self.selected_borda = name
        if custom_hex:
            self.custom_borda_hex = custom_hex

    def set_individual_border(self, path: str, name: str, custom_hex: Optional[str] = None) -> None:
        # a cor fica gravada na imagem: sem isso, mudar a global mudaria esta também
        self.custom_borda_hex_individual[path] = custom_hex or self.border_custom_hex(path)
        self.individual_bordas[path] = name

    def clear_individual_border(self, path: str) -> None:
        self.individual_bordas.pop(path, None)
        self.custom_borda_hex_individual.pop(path, None)

    def clear_individual_borders(self) -> None:
        self.individual_bordas.clear()
        self.custom_borda_hex_individual.clear()

    def apply_border_to_all(self, path: Optional[str] = None) -> None:
        """A borda de `path` vira a global, e nenhuma imagem fica com borda própria."""
        self.selected_borda, self.custom_borda_hex = self.resolve_border_name(path), self.border_custom_hex(path)
        self.clear_individual_borders()

    def set_image_state(self, path: str, pos: Tuple[int, int], size: Tuple[int, int]) -> None:
        self.image_states[path] = {"pos": pos, "size": size}
        self.image_dirty.add(path)
        self.auto_framed.discard(path)

    def set_auto_state(self, path: str, pos: Tuple[int, int], size: Tuple[int, int]) -> bool:
        """Grava um enquadramento automático só se a imagem ainda não tiver um
        (nunca sobrescreve ajuste do usuário) e sem marcá-la como não exportada."""
        if path in self.image_states:
            return False
        self.image_states[path] = {"pos": tuple(pos), "size": tuple(size)}
        self.auto_framed.add(path)
        return True

    @property
    def user_adjusted(self) -> Set[str]:
        return set(self.image_states) - self.auto_framed

    def set_image_adjustments(self, path: str, adjustments) -> bool:
        """Grava os ajustes de cor da imagem; devolve True se mudaram."""
        from src.core.color_adjustments import normalize
        value = normalize(adjustments)
        if value == self.image_adjustments.get(path, {}):
            return False
        if value:
            self.image_adjustments[path] = value
        else:
            self.image_adjustments.pop(path, None)
        self.image_dirty.add(path)
        return True

    def mark_pixels_edited(self, path: str) -> None:
        self.image_dirty.add(path)

    def remove_image(self, path: str) -> None:
        self.image_states.pop(path, None)
        self.image_dirty.discard(path)
        self.auto_framed.discard(path)
        self.individual_bordas.pop(path, None)
        self.custom_borda_hex_individual.pop(path, None)
        self.image_adjustments.pop(path, None)
        if path in self.image_list:
            index = self.image_list.index(path)
            self.image_list.pop(index)
            if not self.image_list:
                self.current_image_index = None
            elif self.current_image_index is not None:
                if index < self.current_image_index:
                    self.current_image_index -= 1
                elif index == self.current_image_index:
                    self.current_image_index = min(index, len(self.image_list) - 1)

    def reset_images(self) -> None:
        self.image_list.clear()
        self.current_image_index = None
        self.image_states.clear()
        self.individual_bordas.clear()
        self.custom_borda_hex_individual.clear()
        self.uploaded_links.clear()
        self.image_dirty.clear()
        self.auto_framed.clear()
        self.image_adjustments.clear()


@dataclass
class UiPreferences:
    appearance_mode: str = DEFAULT_CONFIG["appearance_mode"]
    last_folder: Optional[str] = DEFAULT_CONFIG["last_folder"]
    last_global_borda: str = DEFAULT_CONFIG["last_global_borda"]
    max_workers: Optional[int] = DEFAULT_CONFIG["max_workers"]
    image_cache_max_mb: int = DEFAULT_CONFIG["image_cache_max_mb"]
    thumbnail_batch_size: int = DEFAULT_CONFIG["thumbnail_batch_size"]
    thumbnail_batch_interval_ms: int = DEFAULT_CONFIG["thumbnail_batch_interval_ms"]
    thumbnail_memory_cache_mb: int = DEFAULT_CONFIG["thumbnail_memory_cache_mb"]
    thumbnail_disk_cache_mb: int = DEFAULT_CONFIG["thumbnail_disk_cache_mb"]

    @classmethod
    def from_app_config(cls, app_config):
        return cls(
            appearance_mode=app_config.get("appearance_mode", DEFAULT_CONFIG["appearance_mode"]),
            last_folder=app_config.get("last_folder", DEFAULT_CONFIG["last_folder"]),
            last_global_borda=app_config.get("last_global_borda", DEFAULT_CONFIG["last_global_borda"]),
            max_workers=app_config.get("max_workers", DEFAULT_CONFIG["max_workers"]),
            image_cache_max_mb=app_config.get("image_cache_max_mb", DEFAULT_CONFIG["image_cache_max_mb"]),
            thumbnail_batch_size=app_config.get("thumbnail_batch_size", DEFAULT_CONFIG["thumbnail_batch_size"]),
            thumbnail_batch_interval_ms=app_config.get(
                "thumbnail_batch_interval_ms",
                DEFAULT_CONFIG["thumbnail_batch_interval_ms"],
            ),
            thumbnail_memory_cache_mb=app_config.get(
                "thumbnail_memory_cache_mb",
                DEFAULT_CONFIG["thumbnail_memory_cache_mb"],
            ),
            thumbnail_disk_cache_mb=app_config.get(
                "thumbnail_disk_cache_mb",
                DEFAULT_CONFIG["thumbnail_disk_cache_mb"],
            ),
        )

    def save_to_app_config(self, app_config) -> None:
        # Só o que a sessão altera. Os campos de performance são uma leitura
        # feita na abertura: regravá-los ao fechar desfazia o que o usuário
        # mudou em Configurações durante a sessão.
        app_config.set("last_folder", self.last_folder)
        app_config.set("last_global_borda", self.last_global_borda)
