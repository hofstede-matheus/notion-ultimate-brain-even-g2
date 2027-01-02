@phone
Feature: The commands each glasses screen supports

  A card on the status screen lists what each glasses screen responds to, so the gestures can be
  looked up while wearing the glasses. It is a fixed reference: it does not follow whichever
  screen the glasses are on. The app's Even Hub listing carries the same list.

  What the gestures do is specified in glasses/the-five-gestures.feature and in the task's and
  note's action-menu.feature.

  Scenario: The card lists the commands by screen
    When I open the app
    Then a "Commands" card is shown below the connection status
    And it lists:
      | screen       | command                                                                          |
      | Everywhere   | Tap: choose what is highlighted                                                  |
      | Everywhere   | Swipe: move the highlight or scroll                                              |
      | Everywhere   | Double-tap: go back, or close the app from the main menu                         |
      | Lists        | Tap: open the item                                                               |
      | Lists        | Hold: does nothing                                                               |
      | Task details | Hold: mark the task done, then confirm                                           |
      | Task details | Tap and hold: open page, change due date, change project, mark as done or delete |
      | Note details | Hold: does nothing                                                               |
      | Note details | Tap and hold: open page, change project or delete                                |

  Scenario: The card is always there
    Given the "What's new" card is showing above the connection status
    When I tap "Got it"
    Then the "Commands" card is still shown
    And it has no button to dismiss it
