"""
AdjustmentsMixin — ajustes visuais de imagem: fit, rotação, presets e estilos.

Responsabilidades:
  • Auto fit e ajuste inteligente (detecção de rosto) por imagem individual
  • Aplicação em lote de ajustes de enquadramento
  • Rotação de imagem com refit automático
  • Aplicação de presets de borda/animação
  • Propagação de borda/animação para todas as imagens da lista
"""
from PIL import Image

from src.config.settings import BORDA_HEX
from src.core.image_processor import ImageProcessor
from src.core.rotated_source import RotatedOriginal
from src.core.spilled_image import SpilledImage, is_lazy_edit


class AdjustmentsMixin:

    def apply_auto_fit(self, push_undo=True):
        image = self.get_framing_image()
        if image is None or not self.current_path:
            self.show_warning("Ajuste", "Carregue uma imagem primeiro.")
            return
        if push_undo:
            self.save_state_for_undo("Auto fit")
        result = ImageProcessor.calculate_auto_fit_pos(image, self.editor_state.borda_pos)
        if not result:
            self.show_warning("Ajuste", "Não foi possível calcular o ajuste.")
            return
        new_w, new_h, pos_x, pos_y = result
        self.editor_state.set_image_state(self.current_path, (pos_x, pos_y), (new_w, new_h))
        self.image_canvas.set_image_state((pos_x, pos_y), (new_w, new_h))
        self.show_status("Auto fit aplicado.")

    def apply_intelligent_fit(self, push_undo=True):
        image = self.get_framing_image()
        if image is None or not self.current_path:
            self.show_warning("Ajuste", "Carregue uma imagem primeiro.")
            return
        if self.face_cascade is None:
            # M17: o atalho Alt+F continua ativo mesmo com o botão desabilitado
            self.show_status("Detecção de rosto indisponível — aplicando auto fit.")
            self.apply_auto_fit(push_undo=push_undo)
            return
        if push_undo:
            self.save_state_for_undo("Ajuste inteligente")
        faces = ImageProcessor.detect_faces_ranked(image, self.face_cascade)
        if not faces:
            self.apply_auto_fit(push_undo=False)
            # depois do ajuste: a mensagem dele ("Auto fit aplicado") esconderia esta
            self.show_status("Nenhum rosto detectado: a imagem foi só ajustada à borda.", timeout_ms=8000)
            return
        # repetir o ajuste na mesma imagem passa para o próximo rosto (do maior
        # para o menor): em imagens com várias pessoas, a personagem da custom
        # nem sempre é o maior rosto
        cycle = self.__dict__.setdefault("_face_cycle", {})
        index = cycle.get(self.current_path, -1) + 1
        if index >= len(faces):
            index = 0
        cycle[self.current_path] = index
        if push_undo and len(faces) > 1:
            self._rename_last_undo_step(f"Ajuste inteligente — rosto {index + 1} de {len(faces)}")
        result = ImageProcessor.calculate_intelligent_frame_pos(image, faces[index], self.editor_state.borda_pos)
        if not result:
            self.show_warning("Ajuste", "Não foi possível aplicar o ajuste inteligente.")
            return
        new_w, new_h, pos_x, pos_y = result
        self.editor_state.set_image_state(self.current_path, (pos_x, pos_y), (new_w, new_h))
        self.image_canvas.set_image_state((pos_x, pos_y), (new_w, new_h))
        if len(faces) > 1:
            self.show_status(f"Rosto {index + 1} de {len(faces)} — Alt+F de novo para o próximo.", timeout_ms=8000)
        else:
            self.show_status("Ajuste inteligente aplicado.")

    def rotate_current_image(self, direction):
        if not self.current_path:
            return
        edited = self.edited_images.get(self.current_path)
        if edited is None and self._natural_size_for(self.current_path) is None:
            return  # arquivo ilegível
        self.save_state_for_undo("Rotacionar à esquerda" if direction == "left" else "Rotacionar à direita")
        angle = 90 if direction == "left" else -90
        if edited is None or isinstance(edited, RotatedOriginal):
            # só rotação (sobre o original ou outra rotação): guarda só os graus —
            # o export gira o original em resolução cheia (F10), sem cópia na memória
            total = ((edited.degrees if edited is not None else 0) + angle) % 360
            if total == 0:
                # volta completa: é o próprio arquivo
                self._drop_pixel_edit_for_current()
            else:
                self.set_rotation_for_current(total)
        else:
            # edição de IA: os pixels editados giram junto
            pixels = edited.load() if isinstance(edited, SpilledImage) else edited
            rotated = pixels.rotate(angle, expand=True)
            if pixels is not edited:
                pixels.close()
            self.set_edited_image_for_current(rotated)
            rotated.close()
        self.apply_auto_fit(push_undo=False)
        self.show_status(f"Imagem girada para a {'esquerda' if direction == 'left' else 'direita'}.")

    def apply_preset(self, data):
        from src.core.preset_manager import apply_preset_to_state
        with self.editor_state.marking_changed_looks(BORDA_HEX):
            rest = apply_preset_to_state(
                data, self.editor_state, BORDA_HEX, adjust_paths=[self.current_path] if self.current_path else []
            )
            if self.current_path and "border_name" in data:
                # a borda própria da imagem na tela esconderia a do preset
                self.editor_state.clear_individual_border(self.current_path)
        if "color_adjustments" in rest and self.current_path and hasattr(self, "_on_adjustments_restored"):
            self._on_adjustments_restored()
        if "default_framing" in rest:
            self.set_default_framing(rest["default_framing"], announce=False)
        blacklist = rest.get("danbooru_blacklist")
        if blacklist is not None:
            self.app_config.set("danbooru_tag_blacklist", blacklist)
            self.app_config.save()
            if hasattr(self, "online_tab"):
                self.online_tab.refresh_from_config()
        self.editor_tab.refresh_from_state()
        self.refresh_current_canvas()
        self.refresh_list_indicators()
        self.show_status("Preset aplicado.")

    def set_default_framing(self, mode, announce=True):
        """M11: modo de enquadramento das imagens ainda não enquadradas."""
        if mode not in ("auto_fit", "intelligent"):
            return
        changed = mode != self.editor_state.default_framing
        self.editor_state.default_framing = mode
        self.app_config.set("default_framing", mode)
        self.app_config.save()
        if changed:
            self._reframe_auto_framed_images()
        if hasattr(self, "editor_tab"):
            self.editor_tab.sync_default_framing_combo()
        if announce:
            label = "inteligente (rosto)" if mode == "intelligent" else "auto fit"
            self.show_status(f"Imagens ainda não ajustadas usarão {label}.")

    def _reframe_auto_framed_images(self):
        """Recalcula no modo novo as imagens com enquadramento automático.

        O enquadramento padrão é calculado ao importar; sem isto, trocar o modo
        depois não tinha efeito nenhum nas imagens ainda não ajustadas. Ajustes
        do usuário não são tocados.
        """
        self._framing_generation = getattr(self, "_framing_generation", 0) + 1
        state = self.editor_state
        stale = [path for path in state.image_list if path in state.auto_framed]
        for path in stale:
            state.image_states.pop(path, None)
            state.auto_framed.discard(path)
        if stale and hasattr(self, "_precompute_default_framing"):
            self._precompute_default_framing(stale)

    def _choose_paths_to_reframe(self):
        """Imagens do ajuste em lote: com enquadramentos feitos à mão, quem decide é o usuário."""
        paths = list(self.editor_state.image_list)
        adjusted = self.editor_state.user_adjusted
        untouched = [path for path in paths if path not in adjusted]
        count = len(paths) - len(untouched)
        if not count:
            return paths
        options = [("Todas", paths)]
        if untouched:
            options.append(("Só as não ajustadas", untouched))
        choice = self.ask_choice(
            "Ajuste em lote",
            f"{count} imagem(ns) já têm enquadramento ajustado. Quais devem mudar?",
            [label for label, _paths in options],
        )
        return options[choice][1] if choice is not None else []

    def apply_adjustment_to_all(self, adjustment_name):
        if not self.editor_state.image_list:
            self.show_warning("Ajuste", "Nenhuma imagem carregada.")
            return
        paths = self._choose_paths_to_reframe()
        if not paths:
            return

        # F9: a task roda em worker thread — capturar aqui (GUI thread) cópias
        # imutáveis de tudo que ela precisa; nada compartilhado é tocado depois.
        borda_pos = tuple(self.editor_state.borda_pos)
        snapshots = []
        for path in paths:
            source = self.edited_images.get(path)
            if is_lazy_edit(source):
                snapshots.append((path, source))  # imutável: lido no worker, reduzido
            elif source is not None:
                snapshots.append((path, source.copy()))
            else:
                snapshots.append((path, self._get_preview_cache_copy(path)))

        def task_fn(cancel_event, on_progress):
            updated = {}
            total = len(snapshots)
            try:
                for index, (path, working) in enumerate(snapshots, start=1):
                    if cancel_event and cancel_event.is_set():
                        break

                    if is_lazy_edit(working):
                        working = working.load(1000)
                    elif working is None:
                        with Image.open(path) as source:
                            # o enquadramento só depende das proporções e do rosto:
                            # reduzido na decodificação, como no enquadramento padrão
                            source.draft(source.mode, (1000, 1000))
                            working = source.convert("RGBA")

                    try:
                        if adjustment_name == "auto_fit":
                            result = ImageProcessor.calculate_auto_fit_pos(working, borda_pos)
                        else:
                            face = ImageProcessor.detect_anime_face(working, self.face_cascade)
                            if face:
                                result = ImageProcessor.calculate_intelligent_frame_pos(
                                    working,
                                    face,
                                    borda_pos,
                                )
                            else:
                                result = ImageProcessor.calculate_auto_fit_pos(working, borda_pos)
                        if result:
                            updated[path] = result
                    finally:
                        self._dispose_images([working])
                        snapshots[index - 1] = (path, None)

                    if on_progress:
                        on_progress(index, total, "Aplicando ajuste em lote...")
            finally:
                self._dispose_images([image for _path, image in snapshots])

            return {"updated": updated}

        def on_done(result):
            updated = result.get("updated") or {}
            label = "Auto fit" if adjustment_name == "auto_fit" else "Ajuste inteligente"
            # aplicar no editor_state apenas aqui, na GUI thread (F9)
            for path, (new_w, new_h, pos_x, pos_y) in updated.items():
                if path in self.editor_state.image_list:
                    self.save_state_for_undo_of(path, f"{label} em todas")
                    self.editor_state.set_image_state(path, (pos_x, pos_y), (new_w, new_h))
            if self.current_path:
                state = self.editor_state.image_states.get(self.current_path)
                if state:
                    self.image_canvas.set_image_state(state["pos"], state["size"])
            if hasattr(self, "refresh_list_indicators"):
                self.refresh_list_indicators()
            # M1: confirmação não crítica vai para a status bar, sem modal
            self.show_status(f"{label} aplicado em {len(updated)} imagem(ns).", timeout_ms=6000)

        self.run_task(
            f"qt_adjust_all_{adjustment_name}",
            "Aplicando ajuste em lote",
            task_fn,
            on_done=on_done,
            maximum=max(1, len(snapshots)),
        )

    def copy_framing_to_all(self):
        if not self.current_path:
            self.show_warning("Enquadramento", "Nenhuma imagem selecionada.")
            return
        state = self.editor_state.image_states.get(self.current_path)
        if not state:
            self.show_warning("Enquadramento", "A imagem atual não tem enquadramento definido.")
            return
        image_list = self.editor_state.image_list or []
        if len(image_list) <= 1:
            self.show_warning("Enquadramento", "Não há outras imagens na lista.")
            return
        pos = state["pos"]
        size = state["size"]
        save_for = getattr(self, "save_state_for_undo_of", None)
        for path in image_list:
            if path != self.current_path:
                if save_for:
                    # passo no histórico de cada imagem: desfazer lá volta o enquadramento dela
                    save_for(path, "Enquadramento copiado")
                self.editor_state.set_image_state(path, pos, size)
        self.show_status(f"Enquadramento copiado para {len(image_list) - 1} imagem(ns).")

    def apply_auto_border(self, all_images=False):
        """Borda automática: cor que combina com o que aparece em cada custom.

        Calculada sobre o recorte enquadrado (o que a borda envolve), não sobre
        a imagem inteira, e aplicada como borda individual personalizada — o
        export já sabe lidar, e dá para trocar à mão depois.
        """
        import shutil
        import tempfile

        from src.core.batch_worker import render_custom_crop

        state = self.editor_state
        paths = list(state.image_list) if all_images else ([self.current_path] if self.current_path else [])
        if not paths:
            self.show_warning("Cor automática", "Carregue uma imagem primeiro.")
            return
        batch = self.batch_controller.frozen()  # retrato do estado (GUI thread)

        def task_fn(cancel_event, on_progress):
            colors = {}
            source_dir = tempfile.mkdtemp(prefix="custommaker_autoborder_")
            try:
                for index, path in enumerate(paths, start=1):
                    if cancel_event and cancel_event.is_set():
                        break
                    try:
                        data = batch._get_task_data(path, None, source_dir=source_dir)
                        if data:
                            crop = render_custom_crop(data)
                            try:
                                colors[path] = ImageProcessor.suggest_border_color(crop)
                            finally:
                                crop.close()
                    except Exception:
                        continue  # arquivo ilegível: mantém a borda atual
                    if on_progress:
                        on_progress(index, len(paths), f"Escolhendo cores... {index}/{len(paths)}")
            finally:
                shutil.rmtree(source_dir, ignore_errors=True)
            return colors

        def on_done(colors):
            with state.marking_changed_looks(BORDA_HEX):
                for path, color in colors.items():
                    if path in state.image_list:
                        state.set_individual_border(path, "Cor Personalizada", color)
            self._refresh_borders()
            if len(paths) == 1 and colors:
                self.show_status(f"Cor automática aplicada: {next(iter(colors.values()))}")
            else:
                self.show_status(f"Cor automática aplicada em {len(colors)} imagem(ns).")

        self.run_task(
            "qt_auto_border",
            "Escolhendo cores de borda",
            task_fn,
            on_done=on_done,
            maximum=max(1, len(paths)),
        )

    def apply_style_to_all(self):
        image_list = self.editor_state.image_list or []
        if not image_list:
            self.show_warning("Aplicar a Todas", "Nenhuma imagem na lista.")
            return
        state = self.editor_state
        with state.marking_changed_looks(BORDA_HEX):
            state.apply_border_to_all(self.current_path)
        self.ui_preferences.last_global_borda = state.selected_borda
        self._refresh_borders()
        self.show_status(f"Borda '{state.selected_borda}' aplicada a {len(image_list)} imagem(ns).")

    def clear_all_individual_borders(self):
        state = self.editor_state
        count = len(state.individual_bordas)
        if not count:
            self.show_status("Nenhuma imagem tem borda própria.")
            return
        with state.marking_changed_looks(BORDA_HEX):
            state.clear_individual_borders()
        self._refresh_borders()
        self.show_status(f"{count} imagem(ns) voltaram à borda global.")

    def change_border(self, name, custom_hex=None):
        """Troca a borda da imagem na tela: a própria, se tiver; senão, a global."""
        state = self.editor_state
        with state.marking_changed_looks(BORDA_HEX):
            state.set_border(name, custom_hex, self.current_path)
        self.ui_preferences.last_global_borda = state.selected_borda

    def _refresh_borders(self):
        self.refresh_options_bar()
        self.refresh_current_canvas()
        self.refresh_list_indicators()
