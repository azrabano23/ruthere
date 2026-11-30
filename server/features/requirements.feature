Feature: Must-have ride requirements
  Scenario: Non-Rutgers email rejected
    When an outsider requests a sign-in code
    Then the response status is 400
  Scenario: Unapproved student cannot post
    Given a signed-in student
    When the student posts a trip with 2 seats at 600 cents
    Then the response status is 403
  Scenario: Approved car capacity is enforced
    Given an approved driver with 2 passenger seats
    When the student posts a trip with 3 seats at 600 cents
    Then the response status is 400
  Scenario: Fare split four ways
    Then splitting 2400 cents among 4 riders gives each 600 cents
  Scenario: Fifth rider cannot join
    When five students attempt to share a group of four
    Then the response status is 409
  Scenario: Price cap is enforced
    Given an approved driver with 2 passenger seats
    When the student posts a trip with 2 seats at 2001 cents
    Then the response status is 400
  Scenario: Confirmed earnings only
    Given an approved driver with 2 passenger seats
    When the student posts a trip with 2 seats at 600 cents
    Then the response status is 201
    When a rider reserves and marks the seat paid
    Then driver earnings are 0 cents
    When the driver confirms receipt
    Then driver earnings are 600 cents
